import {chromium} from 'playwright';
import {mkdir,appendFile,writeFile,copyFile} from 'node:fs/promises';
import {join}from'node:path';
const base='http://127.0.0.1:4310';const state=await(await fetch(base+'/api/state')).json();
const session=state.explorations[0],attempt=state.attempts.find(a=>a.attemptId===session.cases[0].attemptId);
await mkdir('capture/assets',{recursive:true});const b=await chromium.launch();const assets=[];
try{
const p=await b.newPage({viewport:{width:1440,height:1000},deviceScaleFactor:2});
const save=async(name,locator,description)=>{const path=`capture/assets/${name}.png`;await locator.screenshot({path,animations:'disabled'});assets.push({file:`${name}.png`,description,url:p.url()});};
await p.goto(base);await p.getByRole('heading',{name:'Workspace overview'}).waitFor();await save('brand',p.locator('.brand'),'Actual Interface wordmark and local badge, captured from app header.');
await p.goto(base+'/#catalog');await p.getByRole('heading',{name:'Task catalog',exact:true}).waitFor();await save('catalog',p.locator('#main'),'Reviewed task catalog with approval status, independent checks, and actual outcomes.');
await p.goto(base+'/#task/products.success');await p.getByRole('heading',{name:'Public task brief'}).waitFor();await save('goal',p.locator('.detail-grid>div').first().locator('section').first(),'Actual user goal and supplied product data.');await save('checks',p.locator('.detail-grid>div').first().locator('section').nth(1),'Two independently implemented product persistence and visibility checks.');
await p.getByRole('button',{name:'Run task →'}).click();await save('run-dialog',p.locator('#dialog'),'Run configuration with Independent agent selected, action/time budgets, and effects. No run is started by this capture.');await p.getByRole('button',{name:'Close dialog'}).click();
await p.goto(base+'/#attempt/'+encodeURIComponent(attempt.key));await p.getByRole('heading',{name:'Execution evidence'}).waitFor();await save('evidence',p.locator('.evidence-layout'),'Real fixture screenshot and recorded evidence event rail.');await save('verified',p.locator('section').filter({has:p.getByRole('heading',{name:'Verification checks',exact:true})}),'Actual satisfied independent checks from the fixture calibration run.');
await p.goto(base+'/#exploration');await p.getByText('8 attempted · 0 not attempted').waitFor();await save('scope',p.locator('.scope-card'),'Approved product-creation scope containing eight allowed cases.');await save('exploration',p.locator('.session-row').first(),'Completed fixture harness session: eight attempted cases, no omitted cases.');
await p.goto(base+'/#settings');await p.getByRole('heading',{name:'Browser profile',exact:true}).waitFor();await save('profiles',p.locator('.settings-section').first(),'Browser width, height, locale, timezone, and color scheme settings.');await save('budgets',p.locator('.settings-section').nth(1),'Capacity, retries, token budget, account references, and worker deadlines.');
await p.goto(base+'/#automation');await p.getByRole('button',{name:'Create trigger',exact:false}).click();await p.getByLabel('Trigger name').fill('Product smoke checks');await save('automation',p.locator('#dialog'),'Recurring or source-change trigger configuration. Captured as setup only; no trigger was enabled.');await p.getByRole('button',{name:'Close dialog'}).click();
const response=await(await fetch(base+'/api/attempt?key='+encodeURIComponent(attempt.key))).json();const video=response.result.video;if(video){await copyFile(join('../../artifacts',attempt.key,video),'capture/assets/fixture-flow.webm');assets.push({file:'fixture-flow.webm',description:'Actual browser recording from successful product creation. Scripted fixture harness calibration, not an independent Codex run.',url:base+'/#attempt/'+encodeURIComponent(attempt.key)});}
await writeFile('capture/extracted/asset-descriptions.md','# Captured assets\n\n'+assets.map(a=>`- ${a.file} — ${a.description}\n  Source: ${a.url}`).join('\n\n'));
await writeFile('capture/extracted/demo-assets.json',JSON.stringify(assets,null,2));console.log(assets.map(a=>a.file));
}finally{await b.close();}
