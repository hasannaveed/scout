import fs from 'node:fs';
const ids=['01-promise','02-define','03-run','04-verify','05-explore','06-repeat','07-close'];
const durations=fs.existsSync('timing.json')?JSON.parse(fs.readFileSync('timing.json','utf8')).map(f=>f.duration):[7,9,9,10,10,9,6];
const labels=['OVERVIEW','DEFINE','RUN','VERIFY','EXPLORE','REPEAT','INTERFACE'];
const titles=['Can users finish<br>the job?','Define the outcome.','Let the agent try.','Inspect the evidence.','Beyond the happy path.','Make checks repeatable.','From goal<br>to evidence.'];
fs.mkdirSync('compositions/frames',{recursive:true});
function frame(i){
const id=ids[i],d=durations[i],q=1;
const key=n=>`f-${id}-${n}`;
const el=(n,cls,style,content)=>`<div id="${key(n)}" class="${key(cls)}" style="${style}">${content}</div>`;
const img=(n,file,style='')=>`<img id="${key(n)}" ${['catalog-image','config-image','evidence-image','automation-image','scope-image'].includes(n)?'data-layout-allow-overflow="true"':''} src="assets/${file}" style="${style}" alt="Actual Interface ${file.replace('.png','').replaceAll('-',' ')}" />`;
const panel=(n,file,style,imgstyle='')=>el(n,'panel',style,img(n+'-image',file,imgstyle));
let content='',motion=[];
const enter=(n,t=.1,dy=30)=>motion.push(`tl.fromTo('#${key(n)}',{opacity:0,y:${dy}},{opacity:1,y:0,duration:.65,ease:'power3.out'},${+(t*q).toFixed(3)});`);
const fade=(n,t)=>motion.push(`tl.to('#${key(n)}',{opacity:0,duration:.2},${+(t*q).toFixed(3)});`);
const text=(n,style,txt)=>el(n,'note',style,txt);
if(i===0){
content+=img('brand','brand.png','position:absolute;left:5cqw;top:5cqh;width:15cqw;height:auto');
content+=el('question','hero','left:5cqw;top:25cqh;width:44cqw',titles[i]);
content+=text('sub','left:5cqw;top:58cqh;width:36cqw','Browser testing.<br>Evidence you can inspect.');
content+=panel('catalog','catalog.png','left:51cqw;top:17cqh;width:44cqw;height:63cqh','width:100%;height:auto');
content+=el('tag','pill','left:5cqw;top:75cqh','LOCAL WORKSPACE / CODEX');
enter('question');enter('catalog',1.4);enter('sub',3.4);enter('tag',4.7);
motion.push(`tl.fromTo('#${key('catalog-image')}',{y:0},{y:-75,duration:1.1,ease:'power2.inOut'},${3.5*q});`);
}else if(i===1){
content+=panel('goal','goal.png','left:17.5cqw;top:27cqh;width:65cqw;height:53cqh','width:100%;height:auto');
content+=panel('checks','checks.png','left:17.5cqw;top:27cqh;width:65cqw;height:53cqh','width:100%;height:auto');
content+=el('caption-a','pill','left:17.5cqw;top:81cqh','APPROVED GOAL + SUPPLIED DATA');
content+=el('caption-b','pill','left:17.5cqw;top:81cqh','PRIVATE, INDEPENDENT SUCCESS CHECKS');
enter('goal');enter('caption-a',.8);fade('goal',2.95);fade('caption-a',2.95);enter('checks',3.16);enter('caption-b',4.0);
}else if(i===2){
content+=el('side','side','left:5cqw;top:34cqh;width:26cqw','Codex<br><span>Bounded actions.<br>Bounded time.</span>');
content+=panel('config','run-dialog.png','left:39cqw;top:27cqh;width:55cqw;height:52cqh','width:100%;height:auto;margin-top:-11cqh');
content+=el('fixture-label','pill','left:5cqw;top:73cqh;width:28cqw','SCRIPTED FIXTURE DEMO');
// The workflow assembler hoists this approved source with explicit root geometry.
const st=3.65*q,vd=d-st;
content+=`<video id="${key('flow')}" class="clip" data-frame-video="approved" data-frame-video-x="690" data-frame-video-y="270" data-frame-video-width="1130" data-frame-video-height="565" data-frame-video-fit="contain" src="assets/fixture-flow-hold.mp4" data-start="${st.toFixed(3)}" data-duration="${vd.toFixed(3)}" data-track-index="3" muted playsinline></video>`;
enter('side',.3);enter('config',.1);fade('config',3.5);enter('fixture-label',3.6);
}else if(i===3){
content+=panel('evidence','evidence.png','left:5cqw;top:28cqh;width:62cqw;height:51cqh','width:100%;height:auto');
content+=el('rail-label','side','left:71cqw;top:33cqh;width:24cqw','Follow<br>every step.');
content+=el('exports','note','left:71cqw;top:63cqh;width:24cqw','Reports + clips<br>Ready to review.');
content+=panel('verified','verified.png','left:5cqw;top:46cqh;width:61cqw;height:34cqh','width:100%;height:auto');
content+=el('fixture-note','pill','left:71cqw;top:76cqh','FIXTURE EVIDENCE');enter('fixture-note',.2);
enter('evidence');enter('rail-label',2.4);motion.push(`tl.to('#${key('evidence-image')}',{scale:1.28,xPercent:-12,transformOrigin:'80% 35%',duration:1.1,ease:'power2.inOut'},${3.3*q});`);enter('verified',4.65);enter('exports',6.5);
}else if(i===4){
content+=panel('scope','scope.png','left:5cqw;top:30cqh;width:90cqw;height:45cqh','width:100%;height:auto');
content+=panel('report','exploration.png','left:5cqw;top:40cqh;width:90cqw;height:35cqh','width:100%;height:auto');
content+=el('total','side','left:5cqw;top:29cqh;width:80cqw','8 attempted. <span>0 omitted.</span>');
content+=el('fixture','pill','left:5cqw;top:77cqh','FIXTURE HARNESS / APPROVED BOUNDARIES');
enter('scope');enter('fixture',.8);motion.push(`tl.to('#${key('scope-image')}',{scale:1.08,y:-15,transformOrigin:'0% 50%',duration:1.1,ease:'power2.inOut'},2.25);`);fade('scope',6.9);enter('total',7.15);enter('report',7.55);
}else if(i===5){
content+=panel('profiles','profiles.png','left:5cqw;top:28cqh;width:48cqw;height:52cqh','width:100%;height:auto');
content+=panel('budgets','budgets.png','left:5cqw;top:28cqh;width:48cqw;height:52cqh','width:100%;height:auto');
content+=panel('automation','automation.png','left:59cqw;top:28cqh;width:36cqw;height:51cqh','width:100%;height:auto');
content+=el('profile-label','pill','left:5cqw;top:81cqh','PROFILES / BUDGETS / RETRIES');
content+=el('trigger-label','pill','left:59cqw;top:81cqh','LOCAL TRIGGERS');
enter('profiles');fade('profiles',1.6);enter('budgets',1.85);enter('profile-label',.8);enter('automation',3.6);enter('trigger-label',6.6);
}else{
content+=img('brand','brand.png','position:absolute;left:40cqw;top:12cqh;width:20cqw;height:auto');
content+=el('closing','hero','left:12cqw;top:29cqh;width:76cqw;text-align:center;font-size:6cqw',titles[i]);
content+=el('cta','cta','left:30cqw;top:66cqh;width:40cqw','Local execution. Reviewable evidence.');
enter('brand');enter('closing',1.4);enter('cta',3.4);
}
const common=i>0&&i<6?`<div class="${key('eyebrow')}">${String(i).padStart(2,'0')} / ${labels[i]}</div><div id="${key('title')}" class="${key('title')}">${titles[i]}</div>`:'';
if(i>0&&i<6)enter('title',.03,18);
const html=`<template>
<style>
@font-face{font-family:Inter;src:url('assets/fonts/Inter-Regular.woff2') format('woff2');font-weight:400 600;font-style:normal;font-display:block}
@font-face{font-family:Inter;src:url('assets/fonts/Inter-Bold.woff2') format('woff2');font-weight:700 900;font-style:normal;font-display:block}
*{box-sizing:border-box}#root{position:absolute;inset:0;width:100%;height:100%;overflow:hidden;container-type:size;font-family:Inter,sans-serif;color:#203047}
.${key('ground')}{position:absolute;inset:0;background:#fff}
.${key('panel')}{position:absolute;border:1.5px solid rgba(49,91,235,.2);border-radius:14px;overflow:hidden;background:#fff}
.${key('panel')} img{display:block}
.${key('hero')}{position:absolute;font-size:5.3cqw;font-weight:700;line-height:1.04;letter-spacing:-.045em}
.${key('title')}{position:absolute;left:5cqw;top:12cqh;font-size:4.2cqw;font-weight:700;line-height:1.08;letter-spacing:-.035em}
.${key('eyebrow')}{position:absolute;left:5cqw;top:6cqh;font-size:1.15cqw;font-weight:700;color:#315beb;letter-spacing:.12em}
.${key('note')}{position:absolute;font-size:1.85cqw;line-height:1.45;color:#168273}
.${key('side')}{position:absolute;font-size:3.1cqw;font-weight:700;line-height:1.2;letter-spacing:-.025em}
.${key('side')} span{font-size:1.8cqw;font-weight:400;line-height:1.5;color:#168273;letter-spacing:0}
.${key('pill')}{position:absolute;background:rgba(49,91,235,.08);border-radius:100px;padding:.6cqw 1.2cqw;font-size:1.15cqw;line-height:1.4;font-weight:700;color:#315beb;letter-spacing:.025em}
.${key('cta')}{position:absolute;background:#315beb;color:#fff;border-radius:100px;padding:1.3cqw;text-align:center;font-size:1.6cqw;font-weight:700}
</style>
<div id="root" data-composition-id="${id}" data-width="1920" data-height="1080" data-duration="${d}">
<div id="${key('ground')}" class="clip ${key('ground')}" data-start="0" data-duration="${d}" data-track-index="0"></div>
${common}${content}
</div>
<script>
window.__timelines=window.__timelines||{};const tl=gsap.timeline({paused:true});
${motion.join('\n')}
window.__timelines['${id}']=tl;
</script>
</template>`;
fs.writeFileSync(`compositions/frames/${id}.html`,html);
}
for(let i=0;i<ids.length;i++)frame(i);
let sb=fs.readFileSync('STORYBOARD.md','utf8');sb=sb.replaceAll('- status: outline','- status: animated');fs.writeFileSync('STORYBOARD.md',sb);
console.log('Built seven real-product scenes.');
