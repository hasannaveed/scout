import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { fixtureTask, workflowTask, createAdapter } from '../fixture/adapter.ts';
import { scriptedProductDriver } from '../fixture/harness.ts';
import { loadProject, workerAdapter } from '../src/project.ts';
import { loadCatalog, approveTask, taskDigest } from '../src/catalog.ts';
import { runTask } from '../src/runner.ts';
import { runSuite } from '../src/suite.ts';
import { runWorker } from '../src/worker.ts';
import { parseExecution, usage } from '../src/execution.ts';
import { acquireLease, listLeases, releaseInspectedLease } from '../src/leases.ts';
import { loadScopes, resolveScope, scopeDigest, parseChoice, runExploration } from '../src/exploration.ts';
import { createSchedule, dueSchedule, scheduleTasks, tickSchedules } from '../src/schedules.ts';
import { sourceImpact } from '../src/impact.ts';
import { analyzeUX } from '../src/ux.ts';
import { maskScreenshot, maskRecording, createClip, videoDuration } from '../src/media.ts';
import { startReview } from '../src/review.ts';

const temp = () => mkdtemp(join(tmpdir(), 'interface-advanced-'));
async function project() { return { ...await loadProject('fixture/project.json'), artifacts: await temp() }; }

test('execution profiles validate masks, rates, accounts, locale, and missing usage', () => {
  const e = parseExecution({ browser: { width: 390, height: 844, locale: 'fr-FR', timezoneId: 'Europe/Paris', masks: [{x: 0, y: 0, width: 20, height: 20}] }, maxTokens: 200, pricing: {inputPerMillion: 2, cachedInputPerMillion: 1, outputPerMillion: 8, currency: 'USD'} });
  assert.equal(e.browser.width, 390);
  assert.deepEqual(usage(undefined, e), {available: false});
  const u = usage({provider:'codex', inputTokens:100, cachedInputTokens:50, outputTokens:10}, e);
  assert.equal(u.available && u.totalTokens, 110); assert.equal(u.available && u.estimatedCost, .00023);
  assert.throws(() => parseExecution({accounts:['same','same']}), /unique/);
  assert.throws(() => parseExecution({browser:{width:390, masks:[{x:380,y:0,width:20,height:20}]}}), /fit/);
  assert.throws(() => parseExecution({browser:{timezoneId:'Imaginary/Zone'}}), /timezone/);
});

test('token budget stops the returned action before it can mutate the browser', async () => {
  const root = await temp();
  const output = await runTask({ task: fixtureTask('success'), adapter:createAdapter(), agent:{provider:'codex'}, agentFactory:async () => ({metadata:{provider:'codex',inputTokens:200,outputTokens:10},decide:async()=>({type:'click',x:980,y:233}),close:async()=>{}}), artifacts:root,maxActions:10,timeoutMs:20000,retainVideo:'failures', execution:parseExecution({maxTokens:100}) });
  assert.notEqual(output.result.verdict,'pass'); assert.match(output.result.stopReason!, /[Tt]oken/);
  assert.equal(output.result.events.filter(e=>e.type==='action').length,0);
  assert.equal(output.result.usage?.available && output.result.usage.totalTokens,210);
});

test('fixture workflow cases require evidence and pass only after actual interactions', async () => {
  for (const kind of ['cancel','refresh-draft','duplicate'] as const) {
    const root = await temp();
    const empty = await runTask({task:workflowTask(kind),adapter:createAdapter(),driver:async()=>({type:'finish',claim:'completed'}),artifacts:root,maxActions:12,timeoutMs:20000,retainVideo:'failures'});
    assert.equal(empty.result.verdict,'fail',kind);
    const real = await runTask({task:workflowTask(kind),adapter:createAdapter(),driver:scriptedProductDriver(),artifacts:root,maxActions:12,timeoutMs:20000,retainVideo:'failures'});
    assert.equal(real.result.verdict,'pass',JSON.stringify({kind,checks:real.result.checks}));
  }
});

test('worker deadline terminates a synchronous hook and quarantines uncertain cleanup', async () => {
  const p = await project();
  p.execution = parseExecution({setupTimeoutMs:1000,cleanupTimeoutMs:1000});
  p.adapter = {module:join(p.artifacts,'hang.ts'),options:{}};
  await writeFile(p.adapter.module, 'export function createAdapter(){return {id:"hang",prepare(){while(true){}}}}');
  const before = Date.now();
  const run = await runSuite({project:p.name,selection:'hang',tasks:[fixtureTask('success')],adapter:workerAdapter(p),agent:p.agent,workerProject:p,execution:p.execution,artifacts:p.artifacts,maxActions:3,timeoutMs:1000,retainVideo:'failures'});
  assert.ok(Date.now()-before < 8000); assert.equal(run.summary.status,'stopped'); assert.equal(run.summary.attempts[0].lifecycle,'interrupted');
  const leases = await listLeases(join(p.artifacts,'.leases')); assert.equal(leases[0].status,'quarantined');
  assert.equal(await acquireLease(join(p.artifacts,'.leases'),'serial-project','other'),undefined);
  await assert.rejects(releaseInspectedLease(join(p.artifacts,'.leases'),leases[0].id,leases[0].token,false),/Confirm/);
  await releaseInspectedLease(join(p.artifacts,'.leases'),leases[0].id,leases[0].token,true);
});

test('worker shutdown watchdog handles adapter timers after a finalized result', async () => {
  const p = await project(); p.execution = parseExecution({setupTimeoutMs:1000,cleanupTimeoutMs:1000});
  p.adapter = {module:join(p.artifacts,'leak.ts'),options:{}};
  await writeFile(p.adapter.module,'export function createAdapter(){return {id:"leak",async prepare(){setInterval(()=>{},1000);throw new Error("setup failure");}}}');
  const before = Date.now();
  const r = await runWorker(p,{task:fixtureTask('success'),agent:p.agent,artifacts:p.artifacts,maxActions:1,timeoutMs:1000,retainVideo:'failures'},false);
  assert.ok(Date.now()-before<8000);assert.equal(r.result.lifecycle,'interrupted');assert.ok(r.result.cleanupError);
});

test('parallel workers have isolated stores and preserve their individual evidence', async () => {
  const p=await project();p.execution=parseExecution({concurrency:2});
  const run=await runSuite({project:p.name,selection:'parallel',tasks:[fixtureTask('success'),workflowTask('cancel')],adapter:workerAdapter(p),driverFactory:scriptedProductDriver,workerProject:p,execution:p.execution,artifacts:p.artifacts,maxActions:12,timeoutMs:20000,retainVideo:'failures'});
  assert.equal(run.summary.allPassed,true,JSON.stringify(run.summary));assert.equal(run.summary.concurrency,2);
  assert.equal((await listLeases(join(p.artifacts,'.leases'))).length,0);
  assert.equal(new Set(run.summary.attempts.map(a=>a.attemptId)).size,2);
});

test('exploration pins scope and task approvals, rejects out-of-scope choices, and exposes only public observations', async () => {
  const p=await project(),catalog=await loadCatalog(p.catalog), scope=(await loadScopes('fixture/scopes.json'))[0];
  assert.equal(resolveScope(scope,catalog).length,8);
  assert.throws(()=>resolveScope({...scope,maxCases:1},catalog),/Approve/);
  const stale=structuredClone(catalog);stale.tasks[0].goal+=' changed';assert.throws(()=>resolveScope(scope,stale),/stale/);
  assert.throws(()=>parseChoice('{"caseId":"cancel","reason":"x","setup":{}}'),/unknown/);
  const bounded={...scope,maxCases:2};bounded.approval={digest:scopeDigest(bounded),reviewedAt:new Date().toISOString()};
  let calls=0;
  const run=await runExploration({project:p,catalog,scope:bounded,harness:true,plannerFactory:async()=>({choose:async(cases,previous)=>{
    assert.deepEqual(Object.keys(cases[0]).sort(),['data','goal','id']);
    if(calls++){assert.equal(previous.length,1);assert.ok(previous[0].screenshots.length);assert.ok(previous[0].actions.length);assert.doesNotMatch(JSON.stringify(previous),/product-saved|verifier|scenario|checks|unsatisfied/);}
    return {caseId:cases.find(c=>c.id==='cancel')?.id??cases[0].id,reason:'Investigate another approved boundary.'};},tokens:()=>0,close:async()=>{}})});
  assert.equal(run.summary.cases.length,2);assert.equal(run.summary.omittedCases.length,6);assert.equal(run.summary.status,'completed');
  assert.ok(!('allPassed' in run.summary));assert.ok(run.summary.cases.every(c=>c.verdict==='pass'));
  const invalid=await runExploration({project:p,catalog,scope,harness:true,plannerFactory:async()=>({choose:async()=>({caseId:'delete-everything',reason:'Outside scope'}),tokens:()=>0,close:async()=>{}})});
  assert.equal(invalid.summary.cases.length,0);assert.equal(invalid.summary.status,'stopped');assert.match(invalid.summary.stopReason!,/outside/);
});

test('schedules debounce source changes and block changed approved task contracts', async () => {
  const catalog=await loadCatalog('fixture/catalog.json');
  const schedule=await createSchedule({title:'Local smoke',kind:'interval',intervalMs:60000,selection:{task:'products.success'},executionKind:'scripted-harness'},catalog,resolve('fixture'),true);
  assert.equal(await dueSchedule(schedule,undefined,Date.parse(schedule.nextAt)-1),false);assert.equal(await dueSchedule(schedule,undefined,Date.parse(schedule.nextAt)),true);
  const changed=structuredClone(catalog);changed.tasks[0]=approveTask({...changed.tasks[0],goal:'New goal'});assert.throws(()=>scheduleTasks(schedule,changed),/changed/);
  schedule.kind='repository';schedule.fingerprint='old';const now=Date.parse(schedule.nextAt);
  assert.equal(await dueSchedule(schedule,'new',now),false);assert.equal(await dueSchedule(schedule,'new',now+4000),false);assert.equal(await dueSchedule(schedule,'new',now+5000),true);
  const root=await temp(),p=await project();p.artifacts=join(root,'artifacts');await mkdir(join(p.artifacts,'.review'),{recursive:true});
  await writeFile(join(root,'project.json'),JSON.stringify(p));
  const path=join(p.artifacts,'.review','schedules.json');schedule.kind='interval';schedule.nextAt=new Date(0).toISOString();
  await writeFile(path,JSON.stringify({version:1,schedules:[schedule]}));
  await tickSchedules({projectPath:join(root,'project.json'),harnessAvailable:true},path);
  const saved=JSON.parse(await readFile(path,'utf8')).schedules[0];assert.equal(saved.lastStatus,'completed');assert.ok(saved.lastRunId);assert.ok(Date.parse(saved.nextAt)>Date.now());
});

test('source impact never rewrites approvals and UX suggestions cannot change verdicts', async () => {
  const root=await temp();await writeFile(join(root,'view.html'),'<button>Create</button>');
  const task=approveTask({...fixtureTask('success'),sources:[{file:'view.html',line:1,fingerprint:createHash('sha256').update('<button>Create</button>').digest('hex')}]});
  const catalog={version:1 as const,tasks:[task],suites:[]},digest=taskDigest(task);
  assert.deepEqual(await sourceImpact(catalog,root),{});await writeFile(join(root,'view.html'),'<button>Add</button>');assert.equal((await sourceImpact(catalog,root))[task.id][0].status,'changed');assert.equal(taskDigest(task),digest);
  const result:any={verdict:'pass',events:[1,2,3].map(id=>({id,phase:'agent',type:'action',detail:{type:'click',x:1,y:2,status:'performed'}}))};
  assert.equal(analyzeUX(result)[0].id,'repeated-clicks');assert.equal(result.verdict,'pass');
});

test('screenshots and recordings are really masked; bounded clips preserve duration', async () => {
  const root=await temp(),browser=await chromium.launch(),page=await browser.newPage({viewport:{width:320,height:320}});
  try {
    await page.setContent('<body style="margin:0;background:red"></body>');
    const masked=await maskScreenshot(await page.screenshot(),[{x:0,y:0,width:80,height:80}]);
    const pixel=async(bytes:Buffer,x:number,y:number)=>page.evaluate(async({base64,x,y})=>{const image=new Image();image.src='data:image/png;base64,'+base64;await image.decode();const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const ctx=canvas.getContext('2d')!;ctx.drawImage(image,0,0);return [...ctx.getImageData(x,y,1,1).data];},{base64:bytes.toString('base64'),x,y});
    assert.deepEqual(await pixel(masked,20,20),[0,0,0,255]);assert.deepEqual(await pixel(masked,150,150),[255,0,0,255]);
    const ffmpeg=createRequire(import.meta.url)('ffmpeg-static');const run=promisify(execFile),source=join(root,'raw.webm'),output=join(root,'masked.webm');
    await run(ffmpeg,['-y','-f','lavfi','-i','color=c=red:s=320x320:d=2','-c:v','libvpx','-threads','1',source]);
    await maskRecording(source,output,[{x:0,y:0,width:80,height:80}]);await assert.rejects(access(source));
    const frame=join(root,'frame.png');await run(ffmpeg,['-y','-i',output,'-frames:v','1',frame]);
    const black=await pixel(await readFile(frame),20,20);assert.ok(black.slice(0,3).every(v=>v<5));
    const clip=join(root,'clip.webm');await createClip(output,clip,.5,1.5);assert.ok(Math.abs(await videoDuration(clip)-1)<.15);
    await assert.rejects(createClip(output,join(root,'bad.webm'),0,130),/120/);
  } finally {await browser.close();}
});

test('new UI controls save settings, approve scopes, run exploration, render clips, and pause triggers', async () => {
  const root=await temp(),p=await project();p.artifacts=join(root,'artifacts');p.catalog=join(root,'catalog.json');
  await writeFile(p.catalog,await readFile('fixture/catalog.json'));
  const scopes=JSON.parse(await readFile('fixture/scopes.json','utf8'));scopes.scopes[0].maxCases=1;scopes.scopes[0].approval={digest:scopeDigest(scopes.scopes[0]),reviewedAt:new Date().toISOString()};
  await writeFile(join(root,'scopes.json'),JSON.stringify(scopes));const path=join(root,'project.json');await writeFile(path,JSON.stringify(p));
  const server=await startReview({projectPath:path,port:0,driverFactory:scriptedProductDriver}),browser=await chromium.launch(),page=await browser.newPage({viewport:{width:1440,height:1000}});
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  try{
    await page.goto(server.url+'/#settings');await page.getByLabel('Width (pixels)',{exact:true}).fill('390');await page.getByLabel('Height (pixels)',{exact:true}).fill('844');
    await page.getByRole('button',{name:'Save settings',exact:true}).click();await page.getByRole('status').filter({hasText:'Settings saved'}).waitFor();
    assert.equal((await loadProject(path)).execution.browser.width,390);
    await page.getByLabel('Width (pixels)',{exact:true}).fill('1100');await page.getByLabel('Height (pixels)',{exact:true}).fill('760');await page.getByRole('button',{name:'Save settings',exact:true}).click();
    await page.goto(server.url+'/#exploration');await page.getByRole('button',{name:'Review scope',exact:true}).click();
    const contract=JSON.parse(await page.getByLabel('Scope contract').inputValue());contract.description+=' Reviewed UI test.';await page.getByLabel('Scope contract').fill(JSON.stringify(contract));await page.getByRole('button',{name:'Save unapproved scope'}).click();
    await page.getByRole('button',{name:'Review & approve'}).click();await page.getByRole('button',{name:'Approve scope',exact:true}).click();
    await page.getByRole('button',{name:'Start exploring →'}).click();await page.getByLabel('Execution',{exact:true}).selectOption('scripted-harness');await page.getByRole('button',{name:'Start session →'}).click();
    await page.getByText('1 attempted · 7 not attempted').waitFor({timeout:30000});
    const state=await(await fetch(server.url+'/api/state')).json();assert.equal(state.explorations[0].cases[0].verdict,'pass');
    await page.goto(server.url+'/#attempt/'+encodeURIComponent(state.attempts[0].key));await page.getByRole('button',{name:'Create clip',exact:true}).click();await page.getByLabel('Start (seconds)',{exact:true}).fill('0');await page.getByLabel('End (seconds)',{exact:true}).fill('1');await page.getByRole('button',{name:'Render clip'}).click();await page.getByRole('link',{name:'Download clip'}).waitFor();
    const clip=await page.getByRole('link',{name:'Download clip'}).getAttribute('href');assert.equal((await fetch(server.url+clip)).status,200);await page.getByRole('button',{name:'Close dialog'}).click();
    await page.goto(server.url+'/#automation');await page.getByRole('button',{name:'Create trigger',exact:false}).click();await page.getByLabel('Trigger name').fill('Fixture smoke');await page.getByLabel('Execution',{exact:true}).selectOption('scripted-harness');await page.getByRole('button',{name:'Enable trigger',exact:true}).click();await page.getByRole('button',{name:'Pause',exact:true}).click();await page.getByRole('button',{name:'Enable',exact:true}).waitFor();
    await page.setViewportSize({width:390,height:844});for(const route of ['exploration','automation','settings']){await page.goto(server.url+'/#'+route);await page.locator('#main h1').waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,route);}
    assert.deepEqual(errors,[]);
  }finally{await browser.close();await server.close();}
});

test('retention preview excludes unfinished evidence and deletion rejects stale previews', async () => {
  const {retentionPreview,deleteReviewedEvidence}=await import('../src/retention.ts');const {randomUUID}=await import('node:crypto');
  const root=await temp(),passed=randomUUID(),running=randomUUID();
  for(const id of [passed,running])await mkdir(join(root,id));
  await writeFile(join(root,passed,'summary.json'),JSON.stringify({status:'completed',allPassed:true}));
  await writeFile(join(root,running,'summary.json'),JSON.stringify({status:'running',allPassed:false}));
  const preview=await retentionPreview(root,0,true);assert.deepEqual(preview.map(e=>e.id),[passed]);
  await writeFile(join(root,passed,'summary.json'),JSON.stringify({status:'stopped',allPassed:false}));
  await assert.rejects(deleteReviewedEvidence(root,preview),/changed/);
  assert.equal((await retentionPreview(root,0,true)).length,0);
  const all=await retentionPreview(root,0,false);await deleteReviewedEvidence(root,all);await assert.rejects(access(join(root,passed)));await access(join(root,running));
  assert.match(await readFile(join(root,'.review','deletions.jsonl'),'utf8'),/deleted/);
});

test('runner applies the actual browser profile and persists only masked finalized media', async () => {
  const p=await project();const execution=parseExecution({browser:{width:390,height:844,locale:'fr-FR',timezoneId:'Europe/Paris',colorScheme:'dark',masks:[{x:0,y:0,width:40,height:40}]}});
  const adapter=createAdapter();let observed=false;
  const wrapped={...adapter,async prepare(context:any){const prepared=await adapter.prepare(context);return {...prepared,async verify(page:any,events:any){assert.deepEqual(await page.viewportSize(),{width:390,height:844});assert.equal(await page.evaluate(()=>navigator.language),'fr-FR');assert.equal(await page.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone),'Europe/Paris');assert.equal(await page.evaluate(()=>matchMedia('(prefers-color-scheme: dark)').matches),true);return prepared.verify(page,events);}};}};
  const run=await runTask({task:fixtureTask('success'),adapter:wrapped,driver:async({observation})=>{assert.deepEqual(observation.viewport,{width:390,height:844});observed=true;return{type:'finish',claim:'stuck'};},artifacts:p.artifacts,maxActions:2,timeoutMs:10000,retainVideo:'all',execution});
  assert.ok(observed);assert.ok(run.result.video?.startsWith('video/'));assert.equal(run.result.cleanupError,undefined);
  const {readdir}=await import('node:fs/promises');assert.deepEqual(await readdir(join(run.directory,'.private-video')),[]);
  const shot=run.result.events.find(e=>e.screenshot)!.screenshot!;const bytes=await readFile(join(run.directory,shot));
  const browser=await chromium.launch();try{const page=await browser.newPage();const pixel=await page.evaluate(async data=>{const img=new Image();img.src='data:image/png;base64,'+data;await img.decode();const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;const ctx=canvas.getContext('2d')!;ctx.drawImage(img,0,0);return [...ctx.getImageData(20,20,1,1).data];},bytes.toString('base64'));assert.deepEqual(pixel,[0,0,0,255]);}finally{await browser.close();}
});
