// Read-only feeds use the calendar provider's refresh cycle. No auth or personal calendar access.
const groups = ["YR","Y1","Y2","Y3","Y4","Y5","Y6"];
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const allowedMonths = [1,2,3,4,5,6,9,10,11,12];
const academicMonths = {1:[9,10,11,12],2:[1,2,3],3:[4,5,6,7]};
const academicNames = {1:"Autumn",2:"Spring",3:"Summer"};
const monthName = new Intl.DateTimeFormat("en-GB",{month:"long",timeZone:"UTC"});
export function readScope(params) {
  const type = params.get("scope");
  if (type === "event") {
    const id = params.get("id");
    if (!uuid.test(id ?? "")) throw new Error("Invalid event.");
    return {type,id:id.toLowerCase(),groups:[],filter:"all",name:"Vineyard School Events – Individual event"};
  }
  const year = Number(params.get("year"));
  const period = Number(params.get("period"));
  if (!["term","month","academic-term"].includes(type) || ![2025,2026,2027].includes(year) ||
      !(type === "term" ? [1,2] : type === "academic-term" ? [1,2,3] : [...allowedMonths,7]).includes(period)) throw new Error("Invalid calendar period.");
  const selected = (params.get("groups") || "").split(",").filter(Boolean);
  if (selected.some(g=>!groups.includes(g) && g!=="whole")) throw new Error("Invalid year groups.");
  const filter = params.get("filter") || "all";
  if (!["all","confirmed","planned","volunteers","planning_session"].includes(filter)) throw new Error("Invalid event filter.");
  const months = type === "month" ? [period] : type === "academic-term" ? academicMonths[period] : period === 1 ? allowedMonths.slice(0,6) : allowedMonths.slice(6);
  const label = type === "month" ? monthName.format(new Date(Date.UTC(year,period-1,1))) : type === "academic-term" ? academicNames[period]+" term" : "Term "+period;
  const selectedGroups = [...groups,"whole"].filter(g=>selected.includes(g));
  const suffix = selectedGroups.map(g=>g==="whole"?"Whole school":g==="YR"?"Reception":"Year "+g.slice(1)).join(", ");
  const filterLabel = {volunteers:"Volunteers needed",planning_session:"Planning sessions",planned:"Planned events"}[filter];
  const displayYear = type === "academic-term" ? (period === 1 ? year+"/"+(year+1) : (year-1)+"/"+year) : year;
  return {type,year,months,groups:selectedGroups,filter,name:"Vineyard School – "+label+" "+displayYear+(suffix?" – "+suffix:"")+(filterLabel?" – "+filterLabel:"")};
}
export function matchesScope(event,scope) {
  if (event.status !== "confirmed") return false;
  if (scope.type === "event") return event.id.toLowerCase() === scope.id;
  if (Number(event.event_date.slice(0,4))!==scope.year || !scope.months.includes(Number(event.event_date.slice(5,7)))) return false;
  if (scope.filter==="planned") return false;
  if (scope.filter==="volunteers" && !(event.event_type!=="planning_session" && event.volunteers_required>0)) return false;
  if (scope.filter==="planning_session" && event.event_type!=="planning_session") return false;
  const g=event.year_groups??[];
  return !scope.groups.length || g.length===7 || scope.groups.some(group=>g.includes(group));
}
const escape = value => String(value??"").replace(/\\/g,"\\\\").replace(/\r\n|\r|\n/g,"\\n").replace(/;/g,"\\;").replace(/,/g,"\\,").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,"");
const encoder=new TextEncoder();
function fold(line) {
  const lines=[];let part="",length=0;
  for(const char of line){
    const n=encoder.encode(char).length;
    if(length+n>75){lines.push(part);part=" ";length=1;}
    part+=char;length+=n;
  }
  lines.push(part);return lines.join("\r\n");
}
const dateKey = d=>d.replaceAll("-","");
const utcStamp = d=>d.toISOString().replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z");
const london = new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
function localTime(date,h,m){
  const [y,mo,d]=date.split("-").map(Number);
  const requested=Date.UTC(y,mo-1,d,h,m);
  let result=requested;
  for(let i=0;i<3;i++){
    const p=Object.fromEntries(london.formatToParts(new Date(result)).map(p=>[p.type,p.value]));
    const observed=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second);
    result+=requested-observed;
  }
  return new Date(result);
}
// Event times are currently free text: preserve the original label and only use a
// timed calendar entry if the range can be interpreted without guessing.
function parseTime(input){
  const s=String(input??"").trim().toLowerCase().replace(/a\.m\./g,"am").replace(/p\.m\./g,"pm");
  const match=/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?(?:\s*(?:[-–—]|to)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?)?$/.exec(s);
  if(!match)return null;
  let [,h,m,a,h2,m2,a2]=match;
  // If one side uses AM/PM, infer the missing side only if the duration is unambiguous.
  const parse=(hour,minute,meridiem)=>{
    hour=Number(hour);minute=Number(minute??0);
    if(minute>59 || (meridiem?(hour<1||hour>12):hour>23))return null;
    if(meridiem)hour=hour%12+(meridiem==="pm"?12:0);
    return hour*60+minute;
  };
  if(!a&&!a2 && ((!m&&!h2)||(h2&&!m&&!m2)))return null;
  if(!a&&!a2 && Number(h)<=12 && (!h2||Number(h2)<=12) && !/^\d{2}:\d{2}(?:\s*(?:[-–—]|to)\s*\d{2}:\d{2})?$/.test(s))return null;
  if(h2 && !a && a2){
    const end=parse(h2,m2,a2);
    const candidates=["am","pm"].map(x=>parse(h,m,x)).filter(x=>x!==null&&end!==null&&end>x&&end-x<=720);
    if(candidates.length!==1)return null;
    return [candidates[0],end];
  }
  if(h2 && a && !a2){
    const start=parse(h,m,a);
    const candidates=["am","pm"].map(x=>parse(h2,m2,x)).filter(x=>x!==null&&start!==null&&x>start&&x-start<=720);
    if(candidates.length!==1)return null;
    return [start,candidates[0]];
  }
  const start=parse(h,m,a),end=h2?parse(h2,m2,a2):null;
  if(start===null || (h2&&(end===null||end<=start)))return null;
  return [start,end];
}
export function buildFeed(events,scope,origin) {
  const visible=events.filter(e=>matchesScope(e,scope));
  const title=scope.type==="event" && visible.length ? "Vineyard School – "+visible[0].name : scope.name;
  const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Vineyard School Events//Calendar Feed//EN","CALSCALE:GREGORIAN","METHOD:PUBLISH","X-WR-CALNAME:"+escape(title),"X-WR-TIMEZONE:Europe/London"];
  for(const event of visible){
    const stamp = new Date(event.created_at || event.event_date+"T00:00:00Z");
    const time = parseTime(event.event_time);
    const url=origin+"/events/view/"+encodeURIComponent(event.id)+"?embed=calendar";
    const note=[event.event_time?"School event time: "+event.event_time:"",
      event.event_type==="planning_session"?"Planning session":"",
      event.year_groups?.length===7?"Year groups: All classes":event.year_groups?.length?"Year groups: "+event.year_groups.join(", "):"",
      "Event details: "+url].filter(Boolean).join("\n");
    lines.push("BEGIN:VEVENT","UID:"+event.id+"@itemswap.co.uk",
      "DTSTAMP:"+utcStamp(Number.isNaN(stamp.getTime())?new Date(event.event_date+"T00:00:00Z"):stamp),
      "SUMMARY:"+escape(event.name),"DESCRIPTION:"+escape(note),"URL:"+url,"STATUS:CONFIRMED");
    if(time){
      const [start,end]=time;
      lines.push("DTSTART:"+utcStamp(localTime(event.event_date,Math.floor(start/60),start%60)));
      if(end!==null)lines.push("DTEND:"+utcStamp(localTime(event.event_date,Math.floor(end/60),end%60)));
    }else{
      const next=new Date(event.event_date+"T00:00:00Z");next.setUTCDate(next.getUTCDate()+1);
      lines.push("DTSTART;VALUE=DATE:"+dateKey(event.event_date),"DTEND;VALUE=DATE:"+dateKey(next.toISOString().slice(0,10)));
    }
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n")+"\r\n";
}
