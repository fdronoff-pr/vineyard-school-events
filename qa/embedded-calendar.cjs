const { chromium, firefox, webkit, devices } = require('playwright');
const assert = require('node:assert/strict');
const fs=require('node:fs');
const LIVE='https://www.vineyard.richmond.sch.uk/news-and-events/event-calendar';
const SCHOOL='https://school-qa.test/event-calendar';
const CAL='https://calendar-qa.test';
const html=fs.readFileSync('public/index.html','utf8');
const all=['YR','Y1','Y2','Y3','Y4','Y5','Y6'];
const fixture=[
['2026-12-10','Autumn event','confirmed',all],
['2027-01-06','January event','confirmed',all],
['2027-03-25','March event','planned',all],
['2027-04-15','April event','confirmed',all],
['2027-05-10','Y6 SPAG SATs','confirmed',['Y6']],
['2027-05-12','May activity','confirmed',all],
['2027-06-11','June activity','confirmed',all],
['2027-07-15','July event','confirmed',all]
].map(([event_date,name,status,year_groups],i)=>({id:'00000000-0000-4000-8000-00000000000'+i,event_date,name,status,event_type:'event',event_category:'internal',year_groups,volunteers_required:0,linked_event_ids:[],event_time:'10:00',created_at:'2026-12-01T00:00:00Z'}));
const engine=process.argv[2], browserTypes={chromium,firefox,webkit};
async function until(fn,description,timeout=20000){const start=Date.now();while(Date.now()-start<timeout){try{if(await fn())return;}catch{} await new Promise(r=>setTimeout(r,200));}throw Error('Timed out: '+description);}
(async()=>{
const browser=await browserTypes[engine].launch({headless:true});
let failed=false;
const {readScope,buildFeed}=await import('../calendar-feed.mjs');
const diagnostic=await browser.newPage();
try{
 const res=await diagnostic.goto(LIVE,{waitUntil:'domcontentloaded',timeout:15000});
 await diagnostic.locator('iframe[title="Event Calendar"]').waitFor({timeout:8000}).catch(()=>{});
 console.log('LIVE DIAGNOSTIC',JSON.stringify({status:res?.status(),url:diagnostic.url(),title:await diagnostic.title(),iframes:await diagnostic.locator('iframe').evaluateAll(xs=>xs.map(x=>({title:x.title,src:x.getAttribute('src')}))),frames:diagnostic.frames().map(f=>f.url()),body:(await diagnostic.locator('body').innerText()).slice(0,280)}));
}catch(e){console.log('LIVE DIAGNOSTIC',e.message);}
await diagnostic.close();
const profiles=[
{name:'desktop',options:{viewport:{width:1366,height:900}}},
{name:'mobile-390',options:{viewport:{width:390,height:844},deviceScaleFactor:2,hasTouch:true,...(engine==='firefox'?{}:{isMobile:true})}},
{name:'mobile-320',options:{viewport:{width:320,height:720},deviceScaleFactor:2,hasTouch:true,...(engine==='firefox'?{}:{isMobile:true})}}
];
for(const {name,options} of profiles){
const context=await browser.newContext(options);
const page=await context.newPage();
await page.route('**/*',async route=>{
 const url=new URL(route.request().url());
 if(url.origin===new URL(SCHOOL).origin)return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}iframe{display:block;border:0;width:min(100% - 24px,744px);height:1800px;margin:auto}</style><iframe title="Event Calendar" src="'+CAL+'/events/?embed=calendar#2027-01-calendar"></iframe>'});
 if(url.origin!==CAL)return route.abort();
 if(url.pathname==='/events/api/events')return route.fulfill({json:fixture});
 if(url.pathname==='/events/api/session')return route.fulfill({json:{signedIn:false}});
 if(url.pathname==='/events/api/calendar.ics')return route.fulfill({contentType:'text/calendar',body:buildFeed(fixture,readScope(url.searchParams),CAL)});
 if(url.pathname.startsWith('/events/api/events/')){const event=fixture.find(e=>e.id===url.pathname.split('/').at(-1));return route.fulfill({json:{event,photos:[],volunteers:null,linkedEvents:[]}});}
 if(url.pathname==='/events/'||url.pathname.startsWith('/events/view/'))return route.fulfill({contentType:'text/html',body:html});
 return route.fulfill({status:404,body:''});
});
const errors=[];
page.on('pageerror',error=>errors.push(error.message));
const frame=page.frameLocator('iframe[title="Event Calendar"]');
const get=sel=>frame.locator(sel), count=()=>get('#school-calendar-total').textContent(), months=()=>get('#school-calendar-months h3').allTextContents();
const check=async(label,fn)=>{try{await fn();console.log('PASS fixture',engine,name,label);}catch(e){failed=true;console.log('FAIL fixture',engine,name,label,e.message);}};
try{
await page.goto(SCHOOL,{waitUntil:'domcontentloaded',timeout:30000});
await get('#school-filters').waitFor({state:'visible',timeout:30000});
await until(async()=>/\d+\s+events?/.test(await count()),'events loaded');
await check('iframe and initial layout',async()=>{assert.equal(await page.locator('iframe[title="Event Calendar"]').count(),1);const g=await get('#public-calendar-filters').evaluate(e=>({viewport:innerWidth,scroll:document.documentElement.scrollWidth,bounds:[...e.querySelectorAll('#calendar-embed-actions > button:not([hidden]), #calendar-embed-filter-label')].filter(b=>b.getBoundingClientRect().width).map(b=>({left:b.getBoundingClientRect().left,right:b.getBoundingClientRect().right,text:b.textContent}))}));console.log('GEOMETRY',JSON.stringify(g));assert.ok(g.scroll<=g.viewport+1,'horizontal overflow');assert.ok(g.bounds.every(b=>b.left>=-1&&b.right<=g.viewport+1),'toolbar clipped');});
await check('Spring and centered count',async()=>{await get('#school-filters [data-term="2"]').click();assert.deepEqual(await months(),['January','February','March']);assert.equal(await get('#year').textContent(),'2026/2027');const offset=await get('.school-calendar-metrics').evaluate(e=>{const r=e.getBoundingClientRect(),p=e.closest('.calendar-period-summary').getBoundingClientRect();return(r.left+r.right-p.left-p.right)/2;});assert.ok(Math.abs(offset)<=2,'count offset '+offset);});
await check('status filter',async()=>{await get('#school-status-filter summary').click();await get('#school-status-filter input[value="confirmed"]').check();assert.equal(await get('#school-status-label').textContent(),'Confirmed');await get('#school-status-filter input[value="all"]').check();await get('#school-status-filter summary').click();});
await check('summer and cross-month school holidays',async()=>{await get('#school-filters [data-term="3"]').click();assert.deepEqual(await months(),['April','May','June','July']);const labels=await get('#school-calendar-months .holiday-month-card').evaluateAll(cards=>cards.map(c=>[...c.querySelectorAll('.term-break-row')].map(r=>r.textContent)));assert.ok(labels[0].some(s=>s.includes('26 Mar')&&s.includes('9 Apr')));assert.ok(labels[1].some(s=>s.includes('31 May'))&&labels[2].some(s=>s.includes('31 May')));});
await check('year group filter and reset',async()=>{const before=await count();await get('#calendar-embed-filter-label').click();await get('#calendar-embed-filter input[value="YR"]').check();assert.equal(await get('#calendar-embed-filter-label').textContent(),'Year groups (1)');assert.notEqual(await count(),before);await get('#calendar-embed-reset').click();assert.equal(await count(),before);});
if(name!=='desktop')await check('mobile sync links',async()=>{assert.ok(await get('#calendar-embed-sync').isVisible(),'sync button hidden');await get('#calendar-embed-sync').click();const apple=await get('#calendar-sync-apple').getAttribute('href'),google=new URL(await get('#calendar-sync-google').getAttribute('href'));assert.ok(apple.startsWith('webcal:'));assert.equal(google.searchParams.get('cid'),apple);const feed=await get('#calendar-sync-link').inputValue();assert.equal(new URL(feed).searchParams.get('scope'),'academic-term');const feedBody=await get('#calendar-sync-link').evaluate(async(el)=>await (await fetch(el.value)).text());assert.ok(feedBody.includes('BEGIN:VCALENDAR'));await get('#calendar-sync-dialog').getByRole('button',{name:'Close',exact:true}).click();});
await check('May month and dual holiday',async()=>{await get('#school-calendar-months .holiday-card-heading').nth(1).click();assert.ok((await get('#school-calendar-heading').textContent()).includes('May'));assert.deepEqual(await get('#school-calendar-days .holiday-day[data-day="31"] .bank-holiday-label').allTextContents(),['Bank Holiday','School holiday']);await get('#school-calendar-days button[data-day="31"]').click();assert.match(await get('#school-calendar-detail').textContent(),/Bank Holiday.*School holiday/s);});
await check('event details and return',async()=>{await get('#school-calendar-days button[data-day="10"]').click();await get('#school-calendar-detail .event-link').first().click({timeout:5000});await until(async()=>{const t=await get('#detail-title').textContent();return t&&t!=='Event details';},'detail loaded');assert.match(await get('#detail-title').textContent(),/SATs/i);await get('#back-to-event-month').click();await get('#school-calendar-heading').waitFor({state:'visible'});assert.match(await get('#school-calendar-heading').textContent(),/May/);});
await check('subscription form opens and closes',async()=>{await get('#calendar-embed-subscribe').click();assert.ok(await get('#calendar-subscribe-dialog').isVisible());await get('#calendar-subscribe-close').click();assert.ok(!(await get('#calendar-subscribe-dialog').isVisible()));});
await check('no uncaught JavaScript exceptions',async()=>{assert.deepEqual(errors,[]);});
}catch(e){failed=true;console.log('FAIL fixture',engine,name,'setup',e.message);}
await context.close();
}
await browser.close();
if(failed)process.exitCode=1;
})().catch(e=>{console.error(e); process.exit(1);});
