import {test} from "node:test";
import assert from "node:assert/strict";
import {readScope,buildFeed,matchesScope} from "./calendar-feed.mjs";
import worker from "./worker.mjs";
const id="01234567-1234-1234-1234-012345678901";
const event={id,name:"School; fête, with a very long name 🎉".repeat(4),event_date:"2027-06-01",event_time:"15:15 - 16:15",status:"confirmed",year_groups:["Y5"],event_type:"event",volunteers_required:2,created_at:"2026-12-01T00:00:00Z"};
const scope=(s)=>readScope(new URLSearchParams(s));
test("period, year groups, whole school, event filter, status",()=>{
 const term=scope("scope=term&year=2027&period=1&groups=Y5&filter=volunteers");
 assert.equal(matchesScope(event,term),true);
 assert.equal(matchesScope({...event,status:"planned"},term),false);
 assert.equal(matchesScope({...event,event_date:"2027-09-01"},term),false);
 assert.equal(matchesScope({...event,year_groups:["Y4"]},term),false);
 assert.equal(matchesScope({...event,year_groups:["YR","Y1","Y2","Y3","Y4","Y5","Y6"]},scope("scope=month&year=2027&period=6&groups=whole")),true);
 assert.equal(matchesScope({...event,event_type:"planning_session"},term),false);
 assert.equal(matchesScope(event,scope("scope=month&year=2027&period=5")),false);
 assert.equal(matchesScope(event,scope("scope=event&id="+id)),true);
 assert.throws(()=>scope("scope=month&year=2027&period=7"));
 assert.throws(()=>scope("scope=term&year=2027&period=1&filter=anything"));
});
test("feed format, stable UID, timezone, escaping, line folding, empty feeds",()=>{
 const s=scope("scope=event&id="+id);
 const feed=buildFeed([event],s,"https://itemswap.co.uk");
 assert.match(feed,/DTSTART:20270601T141500Z/);
 assert.match(feed,/DTEND:20270601T151500Z/);
 assert.match(feed,/UID:01234567-1234-1234-1234-012345678901@itemswap.co.uk/);
 assert.ok(feed.includes("School\\; fête\\,"));
 for(const line of feed.split("\r\n"))assert.ok(Buffer.byteLength(line)<=75);
 assert.ok(!buildFeed([{...event,status:"planned"}],s,"https://itemswap.co.uk").includes("BEGIN:VEVENT"));
 assert.ok(!buildFeed([],s,"https://itemswap.co.uk").includes("BEGIN:VEVENT"));
 const winter=buildFeed([{...event,event_date:"2027-01-06",event_time:"2:15 pm - 3:15 pm"}],s,"https://itemswap.co.uk");
 assert.match(winter,/DTSTART:20270106T141500Z/);
 const unknown=buildFeed([{...event,event_time:"TBC"}],s,"https://itemswap.co.uk");
 assert.match(unknown,/DTSTART;VALUE=DATE:20270601/);
 assert.match(unknown,/DTEND;VALUE=DATE:20270602/);
 const moved=buildFeed([{...event,event_date:"2027-06-02"}],s,"https://itemswap.co.uk");
 assert.match(moved,/UID:01234567-1234-1234-1234-012345678901@itemswap.co.uk/);
 assert.match(moved,/DTSTART:20270602T141500Z/);
});
test("public worker queries only confirmed public events and returns valid feed",async()=>{
 const original=globalThis.fetch;
 let requests=[];
 globalThis.fetch=async(input)=>{const url=new URL(input);requests.push(url);return Response.json(url.searchParams.get("offset")==="0"?[event,{...event,status:"planned"}]:[])};
 try{
  const response=await worker.fetch(new Request("https://itemswap.co.uk/events/api/calendar.ics?scope=term&year=2027&period=1"),{});
  assert.equal(response.status,200);
  assert.match(response.headers.get("content-type"),/text\/calendar/);
  assert.equal((await response.text()).match(/BEGIN:VEVENT/g).length,1);
  assert.equal(requests[0].searchParams.get("status"),"eq.confirmed");
  assert.equal(requests[0].searchParams.getAll("event_date")[0],"gte.2027-01-01");
  assert.equal(requests[0].searchParams.getAll("event_date")[1],"lt.2027-07-01");
  const invalid=await worker.fetch(new Request("https://itemswap.co.uk/events/api/calendar.ics?scope=term&year=2027&period=3"),{});
  assert.equal(invalid.status,400);
 }finally{globalThis.fetch=original;}
});
