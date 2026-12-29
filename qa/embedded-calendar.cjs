const { chromium, firefox, webkit, devices } = require('playwright');
const assert = require('node:assert/strict');
const SCHOOL='https://www.vineyard.richmond.sch.uk/news-and-events/event-calendar';
const engine=process.argv[2], browserTypes={chromium,firefox,webkit};
async function until(fn,description,timeout=20000){const start=Date.now();while(Date.now()-start<timeout){try{if(await fn())return;}catch{} await new Promise(r=>setTimeout(r,200));}throw Error('Timed out: '+description);}
(async()=>{
const browser=await browserTypes[engine].launch({headless:true});
let failed=false;
const profiles=[
{name:'desktop',options:{viewport:{width:1366,height:900}}},
{name:'mobile-390',options:{viewport:{width:390,height:844},deviceScaleFactor:2,hasTouch:true,...(engine==='firefox'?{}:{isMobile:true})}},
{name:'mobile-320',options:{viewport:{width:320,height:720},deviceScaleFactor:2,hasTouch:true,...(engine==='firefox'?{}:{isMobile:true})}}
];
for(const {name,options} of profiles){
const context=await browser.newContext(options);
const page=await context.newPage();
const errors=[];
page.on('pageerror',error=>errors.push(error.message));
const frame=page.frameLocator('iframe[title="Event Calendar"]');
const get=sel=>frame.locator(sel), count=()=>get('#school-calendar-total').textContent(), months=()=>get('#school-calendar-months h3').allTextContents();
const check=async(label,fn)=>{try{await fn();console.log('PASS',engine,name,label);}catch(e){failed=true;console.log('FAIL',engine,name,label,e.message);}};
try{
await page.goto(SCHOOL,{waitUntil:'domcontentloaded',timeout:30000});
await get('#school-filters').waitFor({state:'visible',timeout:30000});
await until(async()=>/\d+\s+events?/.test(await count()),'events loaded');
await check('iframe and initial layout',async()=>{assert.equal(await page.locator('iframe[title="Event Calendar"]').count(),1);const g=await get('#public-calendar-filters').evaluate(e=>({viewport:innerWidth,scroll:document.documentElement.scrollWidth,bounds:[...e.querySelectorAll('#calendar-embed-actions > button:not([hidden]), #calendar-embed-filter-label')].filter(b=>b.getBoundingClientRect().width).map(b=>({left:b.getBoundingClientRect().left,right:b.getBoundingClientRect().right,text:b.textContent}))}));console.log('GEOMETRY',JSON.stringify(g));assert.ok(g.scroll<=g.viewport+1,'horizontal overflow');assert.ok(g.bounds.every(b=>b.left>=-1&&b.right<=g.viewport+1),'toolbar clipped');});
await check('Spring and centered count',async()=>{await get('#school-filters [data-term="2"]').click();assert.deepEqual(await months(),['January','February','March']);assert.equal(await get('#year').textContent(),'2026/2027');const offset=await get('.school-calendar-metrics').evaluate(e=>{const r=e.getBoundingClientRect(),p=e.closest('.calendar-period-summary').getBoundingClientRect();return(r.left+r.right-p.left-p.right)/2;});assert.ok(Math.abs(offset)<=2,'count offset '+offset);});
await check('status filter',async()=>{await get('#school-status-filter summary').click();await get('#school-status-filter input[value="confirmed"]').check();assert.equal(await get('#school-status-label').textContent(),'Confirmed');await get('#school-status-filter input[value="all"]').check();await get('#school-status-filter summary').click();});
await check('summer and cross-month school holidays',async()=>{await get('#school-filters [data-term="3"]').click();assert.deepEqual(await months(),['April','May','June','July']);const labels=await get('#school-calendar-months .holiday-month-card').evaluateAll(cards=>cards.map(c=>[...c.querySelectorAll('.term-break-row')].map(r=>r.textContent)));assert.ok(labels[0].some(s=>s.includes('26 Mar')&&s.includes('9 Apr')));assert.ok(labels[1].some(s=>s.includes('31 May'))&&labels[2].some(s=>s.includes('31 May')));});
await check('year group filter and reset',async()=>{const before=await count();await get('#calendar-embed-filter-label').click();await get('#calendar-embed-filter input[value="YR"]').check();assert.equal(await get('#calendar-embed-filter-label').textContent(),'Year groups (1)');assert.notEqual(await count(),before);await get('#calendar-embed-reset').click();assert.equal(await count(),before);});
if(name!=='desktop')await check('mobile sync links',async()=>{assert.ok(await get('#calendar-embed-sync').isVisible(),'sync button hidden');await get('#calendar-embed-sync').click();const apple=await get('#calendar-sync-apple').getAttribute('href'),google=new URL(await get('#calendar-sync-google').getAttribute('href'));assert.ok(apple.startsWith('webcal:'));assert.equal(google.searchParams.get('cid'),apple);const feed=await get('#calendar-sync-link').inputValue();assert.equal(new URL(feed).searchParams.get('scope'),'academic-term');const res=await context.request.get(feed);assert.ok(res.ok());assert.ok((await res.text()).includes('BEGIN:VCALENDAR'));await get('#calendar-sync-dialog').getByRole('button',{name:'Close',exact:true}).click();});
await check('May month and dual holiday',async()=>{await get('#school-calendar-months .holiday-card-heading').nth(1).click();assert.ok((await get('#school-calendar-heading').textContent()).includes('May'));assert.deepEqual(await get('#school-calendar-days .holiday-day[data-day="31"] .bank-holiday-label').allTextContents(),['Bank Holiday','School holiday']);await get('#school-calendar-days button[data-day="31"]').click();assert.match(await get('#school-calendar-detail').textContent(),/Bank Holiday.*School holiday/s);});
await check('event details and return',async()=>{await get('#school-calendar-days button[data-day="10"]').click();await get('#school-calendar-detail .event-link').first().click();await until(async()=>{const t=await get('#detail-title').textContent();return t&&t!=='Event details';},'detail loaded');assert.match(await get('#detail-title').textContent(),/SATs/i);await get('#back-to-event-month').click();await get('#school-calendar-heading').waitFor({state:'visible'});assert.match(await get('#school-calendar-heading').textContent(),/May/);});
await check('subscription form opens and closes',async()=>{await get('#calendar-embed-subscribe').click();assert.ok(await get('#calendar-subscribe-dialog').isVisible());await get('#calendar-subscribe-close').click();assert.ok(!(await get('#calendar-subscribe-dialog').isVisible()));});
await check('no uncaught JavaScript exceptions',async()=>{assert.deepEqual(errors,[]);});
}catch(e){failed=true;console.log('FAIL',engine,name,'setup',e.message);}
await context.close();
}
await browser.close();
if(failed)process.exitCode=1;
})().catch(e=>{console.error(e); process.exit(1);});
