const groups = [
  ["Finding events", [
    "Find out what’s happening this term",
    "Find the events in February 2027",
    "Find events for your child’s year group",
    "Find an event you can attend as a parent",
    "Find the start of the next school holiday",
    "Find an event that hasn’t been confirmed yet"
  ]],
  ["Event details and volunteering", [
    "Find an event that needs volunteers",
    "Check how many more volunteers it needs",
    "Volunteer for a designated test event and check your confirmation email",
    "Cancel your test volunteer sign-up",
    "Find a designated test planning session and sign up to take part",
    "From the event details, return to that month’s calendar"
  ]],
  ["Staying informed", [
    "If you’d like real updates, subscribe for your child’s year group and confirm by email",
    "Add one confirmed event to your phone calendar",
    "Add a month’s confirmed events to your phone calendar",
    "Find how to print the whole term. You can stop at the preview"
  ]]
];
const questions = [
  ["How easy was the calendar to use?", ["1 – Very difficult","2 – Difficult","3 – OK","4 – Easy","5 – Very easy"]],
  ["What was hard to find?"],
  ["What did you find confusing?"],
  ["Was the difference between planned and confirmed events clear?",true],
  ["Did you understand the colours and icons?",true],
  ["Was the text easy to read on your device?",true],
  ["Would you use the calendar regularly?",["Yes","Maybe","No"]],
  ["How would you prefer to stay informed?",["Email","Phone calendar","Both","Neither"]],
  ["What was missing?"],
  ["If you could change one thing, what would it be?"],
  ["What other ideas or suggestions would make the calendar easier to use or save you time?"]
];
const devices = ["iPhone","Android","Computer","Tablet"];
const choices = {easy:"Completed easily", hard:"Completed with difficulty", failed:"Couldn’t complete", skip:"Not tried"};
const config = {groups,questions,devices,choices};

export function validFeedback({name,device,tasks,answers}) {
  return typeof name === 'string' && name.length<=80 && devices.includes(device)
    && Array.isArray(tasks) && tasks.length===16 && tasks.every(x=>typeof x==='string' && Object.hasOwn(choices,x))
    && tasks.some(x=>x!=='skip') && answers && typeof answers==='object' && !Array.isArray(answers)
    && Object.entries(answers).every(([k,v])=> /^(q[0-9]|q10|note)$/.test(k) && typeof v==='string' && v.length<=600);
}

const clientSource = String.raw`function start({groups,questions,devices,choices},review,signupTest) {
  const el = id=>document.getElementById(id);
  const link = 'https://itemswap.co.uk/events/calendar-testing';
  const endpoint = '/events/api/calendar-testing';
  const tasks = groups.flatMap(g=>g[1]);
  const main = el('main');
  function add(parent,tag,text,cls) {
    const item=document.createElement(tag);
    if(text!=null) item.textContent=text;
    if(cls) item.className=cls;
    parent.append(item);
    return item;
  }
  if(review){
    fetch(endpoint).then(r=>{if(!r.ok) throw Error(); return r.json()}).then(rows=>{
      el('loading').textContent=rows.length+(rows.length===1?' response received':' responses received');
      const scores=[['easy',3,'Good'],['hard',2,'Medium'],['failed',1,'Bad']];
      const counts=tasks.map(()=>({easy:0,hard:0,failed:0,total:0}));
      for(const row of rows){
        counts.forEach((count,i)=>{
          const key=row.tasks[i];
          if(key==='easy'||key==='hard'||key==='failed'){
            count[key]++;
            count.total++;
          }
        });
      }
      const chart=add(main,'section',null,'score-chart');
      add(chart,'h2','Average score by question');
      add(chart,'p',rows.length?'Scores are out of 3 and exclude “Not tried”. Hover over or tap a column to see the response count.':'No responses yet. Scores will appear here after the first submission.');
      const scroll=add(chart,'div',null,'chart-scroll');
      scroll.tabIndex=0;
      scroll.setAttribute('role','region');
      scroll.setAttribute('aria-label','Question scores by section');
      const table=add(scroll,'table');
      table.setAttribute('aria-label','Average scores and response counts by question');
      const head=add(table,'thead');
      const mean=add(head,'tr');
      add(mean,'th','Avg. score').scope='row';
      const body=add(table,'tbody');
      const foot=add(table,'tfoot');
      const numbers=add(foot,'tr');
      add(numbers,'th','Question').scope='row';
      const bands=add(foot,'tr');
      add(bands,'th','Section').scope='row';
      const index=add(main,'details',null,'review-panel');
      add(index,'summary','Questions');
      const columns=add(index,'div',null,'question-columns');
      let number=0;
      for(const [title,items] of groups){
        const band=add(bands,'th',title);
        band.colSpan=items.length;
        band.scope='colgroup';
        const col=add(columns,'div');
        add(col,'h3',title);
        const list=add(col,'ol');
        list.start=number+1;
        for(const task of items){
          add(list,'li',task);
          const label=add(numbers,'th','Q'+(++number));
          label.scope='col';
        }
      }
      const plot=add(body,'tr');
      const axis=add(plot,'th');
      axis.scope='row';
      const scale=add(axis,'div',null,'score-scale');
      for(const [key,score,word] of scores){
        const tick=add(scale,'div',null,'score-'+key);
        add(tick,'span',score);
        tick.append(' '+word);
        tick.style.bottom=(score/3*100)+'%';
      }
      const tip=add(chart,'div',null,'score-tip');
      tip.hidden=true;
      tip.setAttribute('aria-hidden','true');
      const hide=()=>{tip.hidden=true};
      scroll.addEventListener('scroll',hide);
      window.addEventListener('resize',hide);
      document.addEventListener('pointerdown',e=>{if(!e.target.closest('.score-lane')) hide()});
      counts.forEach((c,i)=>{
        const cell=add(plot,'td');
        const lane=add(cell,'div',null,'score-lane');
        const avg=c.total?(3*c.easy+2*c.hard+c.failed)/c.total:null;
        const q='Q'+(i+1);
        const value=add(mean,'td',avg===null?'–':avg.toFixed(1));
        value.setAttribute('aria-label',q+', '+(avg===null?'no scores':avg.toFixed(2)+' out of 3'));
        const message=q+' · '+c.total+(c.total===1?' response':' responses');
        lane.tabIndex=0;
        lane.setAttribute('role','img');
        lane.setAttribute('aria-label',message);
        function show(){
          tip.textContent=message;
          tip.hidden=false;
          const box=lane.getBoundingClientRect(), frame=chart.getBoundingClientRect();
          const half=tip.offsetWidth/2+6;
          tip.style.left=Math.min(frame.width-half,Math.max(half,box.left-frame.left+box.width/2))+'px';
          tip.style.top=(box.top-frame.top-6)+'px';
        }
        lane.onpointerenter=lane.onfocus=lane.onclick=show;
        lane.onpointerleave=lane.onblur=hide;
        lane.onkeydown=e=>{if(e.key==='Escape') hide()};
        if(avg===null) return;
        const bar=add(lane,'div',null,'score-bar score-'+(avg>=2.5?'easy':avg>=1.5?'hard':'failed'));
        bar.style.height=(avg/3*100)+'%';

      });
      add(chart,'small','Scroll across to see all questions.','scroll-hint');
      const feedback=add(main,'details',null,'review-panel');
      add(feedback,'summary','Feedback details');
      const individual=add(feedback,'div',null,'individual');
      if(!rows.length) add(individual,'p','No responses yet.');
      for(const row of rows){
        const section=add(individual,'details');
        add(section,'summary',(row.name||'Anonymous')+' · '+row.device+' · '+new Date(row.created_at).toLocaleString('en-GB'));
        tasks.forEach((t,i)=>{
          const line=add(section,'p',(i+1)+'. '+t+' ');
          add(line,'span',choices[row.tasks[i]],'result-label '+row.tasks[i]);
        });
        if(row.answers.note) add(section,'p','Task comments — '+String(row.answers.note));
        questions.forEach(([q],i)=>{
          const answer=row.answers['q'+i];
          if(typeof answer==='string' && answer) add(section,'p',q+' '+answer);
        });
      }
    }).catch(()=>el('loading').textContent='Could not load responses. Please sign in again and reload.');
    return;
  }
  el('share').onclick=async()=>{
    el('dialog').showModal();
    try {
      const session=await fetch('/events/api/session',{cache:'no-store'});
      el('invite').hidden=!(session.ok && (await session.json()).signedIn);
    } catch { el('invite').hidden=true; }
  };
  el('close').onclick=()=>el('dialog').close();
  el('copy').onclick=async()=>{
    try {await navigator.clipboard.writeText(link); el('message').textContent='Link copied.'}
    catch {el('url').select(); el('message').textContent='Copy the selected link.'}
  };
  let batchId;
  el('emails').oninput=()=>{batchId=null;el('message').textContent=''};
  el('invite').onsubmit=async e=>{
    e.preventDefault();
    const emails=[...new Set(el('emails').value.trim().toLowerCase().split(/[,;\s]+/).filter(Boolean))];
    if(!emails.length || emails.length>100 || emails.some(v=>!/^[-a-z0-9._+]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(v))){
      el('message').textContent='Please check each email address.'; return;
    }
    const button=el('sendInvites');
    if(button.disabled) return;
    button.disabled=true;
    el('emails').readOnly=true;
    el('message').textContent='Sending…';
    try {
      batchId ||= crypto.randomUUID();
      const response=await fetch(endpoint+'/invite',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({emails,id:batchId})});
      const result=await response.json();
      if(!response.ok || result.sent!==emails.length) throw Error();
      el('emails').value='';
      batchId=null;
      el('message').textContent=result.sent===1?'Invitation sent.':result.sent+' invitations sent.';
    } catch {
      el('message').textContent='Couldn’t confirm sending. Check your sign-in and the addresses, then try again.';
    } finally {
      button.disabled=false;
      el('emails').readOnly=false;
    }
  };
  const form=el('feedback');
  function select(label,key,options,placeholder){
    const s=add(label,'select');
    s.name=key;
    s.add(new Option(placeholder,''));
    for(const [value,text] of Object.entries(options)) s.add(new Option(text,value));
    return s;
  }
  const list=values=>Object.fromEntries(values.map(v=>[v,v]));
  select(el('device'),'device',list(devices),'Choose device').required=true;
  let n=0;
  const ratings=[];
  let closeMenu=()=>{};
  function resultControl(row,key,caption,onResult){
    const box=add(row,'div',null,'result-box');
    const button=add(box,'button','Choose result');
    button.type='button';
    button.id=key;
    button.setAttribute('role','combobox');
    button.setAttribute('aria-labelledby',caption.id);
    button.setAttribute('aria-controls',key+'-list');
    button.setAttribute('aria-expanded','false');
    const menu=add(box,'div',null,'result-menu');
    menu.id=key+'-list';
    menu.hidden=true;
    menu.setAttribute('role','listbox');
    menu.setAttribute('aria-labelledby',caption.id);
    let index=0;
    const options=Object.entries({'':'Choose result',...choices}).map(([value,title],i)=>{
      const item=add(menu,'div',title,'result-label '+value);
      item.setAttribute('role','option');
      item.setAttribute('aria-selected',String(!value));
      item.id=key+'-opt'+i;
      item.dataset.value=value;
      item.onmousedown=e=>e.preventDefault();
      item.onclick=()=>{
        const previous=button.value;
        button.value=value;
        button.textContent=title;
        options.forEach(o=>o.setAttribute('aria-selected',String(o===item)));
        close();
        button.focus({preventScroll:true});
        update();
        onResult(previous);
      };
      return item;
    });
    function close(){
      menu.hidden=true;
      button.setAttribute('aria-expanded','false');
      button.removeAttribute('aria-activedescendant');
    }
    function highlight(i){
      index=Math.max(0,Math.min(options.length-1,i));
      options.forEach((o,j)=>o.classList.toggle('active',j===index));
      button.setAttribute('aria-activedescendant',options[index].id);
      options[index].scrollIntoView({block:'nearest'});
    }
    function open(){
      closeMenu();
      closeMenu=close;
      const rect=button.getBoundingClientRect();
      const below=innerHeight-rect.bottom;
      menu.classList.toggle('above',below<240 && rect.top>below);
      menu.style.maxHeight=Math.max(96,Math.max(below,rect.top)-14)+'px';
      menu.hidden=false;
      button.setAttribute('aria-expanded','true');
      highlight(options.findIndex(o=>o.dataset.value===button.value));
    }
    button.onclick=()=>menu.hidden?open():close();
    button.onkeydown=e=>{
      const k=e.key;
      if(k==='Tab'||k==='Escape'){close();return}
      if(!['Enter',' ','ArrowDown','ArrowUp','Home','End'].includes(k)) return;
      e.preventDefault();
      if(k==='Enter'||k===' '){if(menu.hidden) open(); else options[index].click();return}
      if(menu.hidden) open();
      highlight(k==='Home'?0:k==='End'?options.length-1:index+(k==='ArrowDown'?1:-1));
    };
    return button;
  }
  for(const event of ['pointerdown','focusin']) document.addEventListener(event,e=>{
    if(!e.target.closest('.result-box')) closeMenu();
    else if(!e.target.closest('.result-box').querySelector('[aria-expanded="true"]')) closeMenu();
  });
  for(const [title,items] of groups){
    const card=add(el('fields'),'section',null,'task-group');
    const heading=add(card,'h3');
    const toggle=add(heading,'button',title);
    toggle.type='button';
    const section=add(card,'div');
    section.id='tasks-'+(n+1);
    toggle.setAttribute('aria-controls',section.id);
    toggle.setAttribute('aria-expanded','true');
    toggle.onclick=()=>{
      closeMenu();
      section.hidden=!section.hidden;
      toggle.setAttribute('aria-expanded',String(!section.hidden));
    };
    if(n===6 && signupTest) add(section,'p',"Don't worry, all sign-ups will be cleared before 4-Jan.",'task-note');
    if(n===12) add(section,'p','These tasks make real changes to your email subscriptions or phone calendar. The school calendar already includes confirmed and planned events, so you can use it to stay up to date with what’s happening at school.','task-note');
    const groupRatings=[];
    function onResult(previous){
      if(previous && previous!=='skip') return;
      if(!groupRatings.every(control=>control.value && control.value!=='skip')) return;
      toggle.click();
      toggle.focus({preventScroll:true});
      toggle.scrollIntoView({block:'nearest'});
    }
    for(const task of items){
      const row=add(section,'div',null,'row');
      const caption=add(row,'label',++n+'. '+task);
      caption.id='task'+n;
      caption.htmlFor='t'+n;
      const control=resultControl(row,'t'+n,caption,onResult);
      groupRatings.push(control);
      ratings.push(control);
    }
  }
  function area(parent,title,key){
    const label=add(parent,'label',title,'block');
    const a=add(label,'textarea');
    a.name=key; a.maxLength=600; a.rows=key==='q10'?4:2;
  }
  const intro=add(el('fields'),'div',null,'group-title feedback-title');
  add(intro,'h2','Your feedback').id='feedback-title';
  add(intro,'p','Tell us what worked well and what we could improve. All questions in this section are optional.');
  const section=add(el('fields'),'section',null,'answers');
  section.setAttribute('aria-labelledby','feedback-title');
  area(section,'What went wrong? Include the task number if you can.','note');
  questions.forEach(([title,options],i)=>{
    if(!options) return area(section,title,'q'+i);
    select(add(section,'label',title,'row'),'q'+i,list(options===true?['Yes','Partly','No','Unsure']:options),'Choose answer');
  });
  function update(){
    ratings.forEach(s=>s.className=s.value||'placeholder');
    el('count').textContent=ratings.filter(s=>s.value && s.value!=='skip').length+' of '+ratings.length+' tasks tried';
  }
  form.onchange=update;
  window.onpageshow=update;
  update();
  form.onsubmit=async e=>{
    e.preventDefault();
    const data=Object.fromEntries(new FormData(form));
    if(!ratings.some(s=>s.value && s.value!=='skip')){
      el('error').textContent='Choose a result for at least one task before submitting.';
      const firstGroup=ratings[0].closest('.task-group');
      firstGroup.querySelector('h3 button[aria-expanded="false"]')?.click();
      ratings[0].focus(); el('notice').textContent=el('error').textContent; return;
    }
    const payload={name:data.name.trim(),device:data.device,tasks:ratings.map(s=>s.value||'skip'),
      answers:Object.fromEntries(Object.entries(data).filter(([key])=>key==='note'||key.startsWith('q')))};
    el('send').disabled=true;
    try {
      const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      if(response.status!==201) throw Error();
      main.innerHTML='<section><h1>Thank you!</h1><p>Your feedback has been saved. It will help us improve the school calendar.</p></section>';
      window.scrollTo(0,0); main.focus();
    } catch {
      el('send').disabled=false;
      el('error').textContent='We couldn’t save your feedback. Your answers are still here. Please try again.';
    }
  };
}`;
export function testingPage(review,method){
  const title=review?'Calendar test results':'Help test the events calendar';
  const html=`<!doctype html><html lang="en-GB"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | The Vineyard School</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Libre+Baskerville:wght@700&amp;family=Open+Sans:wght@400..800&amp;display=swap">
<style>
*{box-sizing:border-box}body{margin:0;background:#f5f7fc;color:#24324b;font:16px/1.45 "Open Sans",Arial,sans-serif}
header{background:#1b3270;color:white}nav,main{width:min(960px,92%);margin:auto}
nav,.logo,.actions,.row,.pair{display:flex;align-items:center;gap:14px}nav,.row{justify-content:space-between}
nav{min-height:91px}.logo{font:700 17px/1.19 "Libre Baskerville",Georgia,serif;letter-spacing:.235em}
img{width:82px;height:64px;object-fit:contain;filter:brightness(0) invert(1)}
main{padding:30px 0 70px}h1,h2,h3,summary{font-family:"Open Sans",Arial,sans-serif;color:#1b3270;line-height:1.22;margin:0 0 14px}
h1{font-size:clamp(26px,4vw,34px)}h1:after{content:"";display:block;width:62px;height:4px;background:#f59834;margin-top:12px}
h2,h3{font-size:21px}p{margin:10px 0 16px}.task-note{color:rgba(36,50,75,.75)}section,details,dialog{background:white;border:1px solid #ced8ec;border-radius:12px;padding:22px;margin:20px 0}
button,.button,select,input,textarea{font:inherit;border-radius:6px;padding:10px 12px;min-height:44px}
button,.button,summary{cursor:pointer;font-weight:bold}button,.button{background:#3b5496;color:white;border:0;text-decoration:none}
.actions .button{display:inline-flex;align-items:center;gap:7px}
button:disabled{opacity:.6}nav button{border:1px solid #ffffffa8;background:transparent;display:flex;align-items:center;gap:7px}
.actions{flex-wrap:wrap}
.group-title{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 14px;margin:30px 0 14px}
.group-title h2{font-size:25px;margin:0}
.group-title span,.group-title p{color:#63718d;font-size:15px;font-weight:400;margin:0}
.feedback-title p{flex-basis:100%}
.group-title+section,#fields>section:first-child,.answers .block:first-child{margin-top:0}
.answers .block:last-child{margin-bottom:0}
@media(max-width:660px){.group-title h2{font-size:22px}.group-title{gap:4px 10px;margin-top:24px}.group-title span{font-size:14px}}
.pair label{flex:1;min-width:0}input,textarea,select{display:block;width:100%;border:1px solid #a6b6d4;background:white;color:#1b3270;margin-top:5px}
.task-group{padding:0;--inset:22px}
@media(max-width:660px){.task-group{--inset:16px}}
.task-group h3{margin:0}
.task-group h3 button{display:flex;width:100%;align-items:center;justify-content:space-between;gap:14px;text-align:left;background:#e9edf7;color:inherit;font:inherit;padding:16px var(--inset);border-radius:11px}
.task-group h3 button[aria-expanded=true]{border-radius:11px 11px 0 0;border-bottom:1px solid #bfc6d7}
.task-group h3 button:hover{background:#e0e7f6}
.task-group h3 button::after{content:"";flex:none;width:9px;height:9px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg);margin:0 5px 5px 0}
.task-group h3 button[aria-expanded=true]::after{transform:rotate(225deg);margin:5px 5px 0 0}
.task-group>div{padding:0 var(--inset) 18px}
.task-group .row:first-child{border-top:0}
.task-group .task-note{margin:0 calc(-1 * var(--inset));padding:16px var(--inset);background:#f0f2f9}
textarea{resize:vertical}.row{border-top:1px solid #e0e6f0;padding:13px 0}.row:last-child{padding-bottom:0}
.row select,.result-box{margin:0;flex:0 0 275px;width:275px}.block{display:block;margin:14px 0}
.result-box .easy{background-color:#e4f6eb;border-color:#59a579;color:#145835}.result-box .hard{background-color:#fff2de;border-color:#e1a145;color:#814000}.result-box .failed{background-color:#ffe8e9;border-color:#db797f;color:#91232f}.result-box .skip{background-color:#eef1f6;color:#1b3270}
.result-box{position:relative;min-width:0}
.result-box button{width:100%;display:flex;align-items:center;gap:9px;font-weight:400;text-align:left;border:1px solid #a6b6d4}
.result-box button.placeholder,select:has(option[value=""]:checked),select option[value=""]{color:#8d99b8;background-color:white}
select option:not([value=""]){color:#1b3270}
.result-menu{position:absolute;top:calc(100% + 4px);left:0;right:0;z-index:4;overflow:auto;background:white;color:#1b3270;border:1px solid #a6b6d4;border-radius:6px;box-shadow:0 4px 12px #1b32701a}
.result-menu.above{top:auto;bottom:calc(100% + 4px)}
.result-menu .result-label{display:flex;align-items:center;gap:9px;padding:10px 12px;min-height:44px;cursor:pointer;background:white}
.result-menu .active,.result-menu .result-label:hover{background:#edf2fa}
.result-menu [aria-selected=true]{font-weight:600}
.easy{--dot:#20a05c}.hard{--dot:#f48716}.failed{--dot:#df363f}.skip{--dot:#919ba9}
.result-box button:not(.placeholder)::before,.result-label:not([data-value=""])::before{content:"";display:inline-block;flex:none;width:13px;height:13px;border-radius:50%;background:var(--dot)}
details .result-label{background:none}.result-label::before{vertical-align:middle}details .result-label::before{margin-right:6px}
select,.result-box button{
  -webkit-appearance:none;appearance:none;
  line-height:22px;padding-right:38px;
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M1 1.5 6 6.5 11 1.5' stroke='%231b3270' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' fill='none'/%3E%3C/svg%3E");
  background-repeat:no-repeat;background-position:right 17px center;
}
@media(forced-colors:active){select{appearance:auto;background-image:none;padding-right:12px}}
dialog{width:min(92%,490px);margin:auto;color:inherit}dialog::backdrop{background:#101c40a8}
#close{float:right;padding:0 12px;background:#e9edf7;color:#1b3270;font-size:22px}
#message{color:#1b3270}#error,#notice{color:#922433}details{overflow-wrap:anywhere}summary{margin:0}
@media(max-width:660px){nav{min-height:74px}.logo{font-size:12px;gap:6px}img{width:50px;height:48px}main{padding-top:20px}
section,dialog,details{padding:16px}.pair,.row{display:grid;grid-template-columns:minmax(0,1fr);gap:8px}.row select,.result-box{width:100%}.actions{gap:10px}nav button{font-size:14px}}

.score-chart{padding:20px;position:relative}
.score-tip{position:absolute;z-index:3;transform:translate(-50%,-100%);background:#1b3270;color:white;padding:6px 10px;border-radius:6px;font-size:13px;pointer-events:none;white-space:nowrap}
.score-lane{cursor:help}
.score-chart h2{margin-bottom:6px}
.score-chart p,.scroll-hint{color:#586987;font-size:14px;margin-top:0}
.chart-scroll{overflow-x:auto}
.score-chart table{width:100%;min-width:820px;table-layout:fixed;border-spacing:0;font-size:14px;text-align:center;color:#1b3270;font-variant-numeric:tabular-nums}
.score-chart th,.score-chart td{padding:8px 0;border-bottom:1px solid #e1e7f3}
.score-chart tr>:first-child{width:104px;position:sticky;left:0;background:white;text-align:left;padding-left:6px;z-index:1}
.score-chart thead tr>th,.score-chart thead tr>td,.score-chart thead tr>th:first-child{background:#f3f6fb;font-weight:700}
.score-chart tfoot tr:first-child{font-size:13px}
.score-chart tfoot tr:last-child th{background:#e9edf7;padding:10px 4px;border-bottom:0}
.score-chart tfoot tr:last-child th+th{border-left:2px solid white}
.score-chart tr:first-child>:is(:nth-child(8),:nth-child(14)){border-left:2px solid #cfdaeb}
.score-chart tbody :is(td,th){padding-block:22px 0;vertical-align:bottom;font-size:13px}
.score-scale,.score-lane{height:210px;position:relative}
.score-lane{background:repeating-linear-gradient(to bottom,#dce3f0 0 1px,transparent 1px 70px)}
.score-scale>div{position:absolute;transform:translateY(50%);white-space:nowrap}
.score-scale span{display:inline-grid;place-items:center;background:var(--fill);color:var(--ink);border-radius:50%;width:24px;height:24px;font-weight:700}
.score-hard{--fill:#ffda50;--ink:#523b00}.score-failed{--fill:#c93946;--ink:white}.score-easy{--fill:#18824b;--ink:white}
.score-bar{position:absolute;bottom:0;left:20%;width:60%;background:var(--fill);border-radius:4px 4px 0 0}
.scroll-hint{display:none}
.review-panel{padding:0}
.review-panel>summary{list-style:none;background:#e9edf7;display:flex;align-items:center;justify-content:space-between;font-size:20px;padding:16px 20px;border-radius:11px}
.review-panel>summary::-webkit-details-marker{display:none}
.review-panel>summary:after{content:"";width:9px;height:9px;transform:rotate(45deg);border-right:2px solid;border-bottom:2px solid;margin:0 5px 4px}
.review-panel[open]>summary{border-radius:11px 11px 0 0;border-bottom:1px solid #bfc6d7}
.review-panel[open]>summary:after{transform:rotate(225deg);margin-top:6px}
.question-columns{display:grid;grid-template-columns:repeat(3,1fr);padding:20px;gap:24px}
.question-columns h3{font-size:17px}
.question-columns ol{margin:0;padding-left:25px;font-size:14px}
.question-columns li{margin:0 0 12px;padding-left:3px}
.question-columns li::marker{font-weight:700;color:#3b5496}
.individual{padding:0 16px}
@media(max-width:940px){.scroll-hint{display:block;margin:14px 0 0}}
@media(max-width:720px){.question-columns{grid-template-columns:1fr;gap:12px}.score-chart{padding:14px}.review-panel>summary{font-size:18px;padding:15px}.individual{padding:0 10px}}
</style>
<header><nav><div class="logo"><img alt="" src="data:image/png;base64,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">THE<br>VINEYARD<br>SCHOOL</div>
${review?'':'<button id="share"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3 L9 7 L5 11"/></svg>Share</button>'}</nav></header>
<main id="main" tabindex="-1"><h1>${title}</h1>
${review?'<p id="loading">Loading responses…</p>':`
<p>Please set aside 10–15 minutes. Open the calendar in a new tab, try each task and return here to choose a result. If you get stuck, tell us where. You can skip tasks and submit a partial response.</p>
<div class="actions"><a class="button" target="_blank" rel="noopener" href="https://www.vineyard.richmond.sch.uk/news-and-events/event-calendar">Open calendar<svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3 L9 7 L5 11"/></svg></a></div>
<form id="feedback"><section class="pair"><label>Your name (optional)<input name="name" maxlength="80" autocomplete="off"></label><label id="device">Which device are you testing on?</label></section>
<div role="alert" id="notice"></div><div class="group-title"><h2>Test tasks</h2><span id="count" aria-live="polite"></span></div>
<div id="fields"></div>
<p>Calendar administrators will use your answers to improve the calendar. Please leave out children’s names, email addresses and other personal details.</p>
<div id="error" role="alert"></div><button id="send">Submit feedback</button></form>
<dialog id="dialog" aria-labelledby="sharetitle"><button id="close" aria-label="Close">×</button><h2 id="sharetitle">Share the test</h2>
<label class="block">Testing page link<input id="url" readonly value="https://itemswap.co.uk/events/calendar-testing"></label><button id="copy">Copy link</button>
<form id="invite" hidden><label class="block">Email addresses<textarea id="emails" rows="3" maxlength="1200" required placeholder="Separate addresses with commas or new lines"></textarea></label>
<p>Each recipient will receive a separate invitation.</p><button id="sendInvites">Send email</button></form><p role="status" id="message"></p></dialog>`}
</main><script>(${clientSource})(${JSON.stringify(config)},${review},${Date.now()<Date.parse('2027-01-04T00:00:00Z')})</script></html>`;
  return new Response(method==='HEAD'?null:html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','X-Frame-Options':'DENY'}});
}
