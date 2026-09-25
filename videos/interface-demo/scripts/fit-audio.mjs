import fs from 'node:fs';import {execFileSync} from 'node:child_process';
const source='audio_meta.original.json';if(!fs.existsSync(source))fs.copyFileSync('audio_meta.json',source);
const meta=JSON.parse(fs.readFileSync(source,'utf8'));
const sum=meta.voices.reduce((s,v)=>s+v.duration_s,0),pad=(60-sum)/7;if(pad<.2)throw Error('Narration needs an editorial trim');
let start=0;const timing=[];fs.mkdirSync('assets/voice/final',{recursive:true});
for(const v of meta.voices){const duration=v.frame===7?+(60-start).toFixed(3):+(v.duration_s+pad).toFixed(3);const path=`assets/voice/final/${String(v.frame).padStart(2,'0')}.wav`;
execFileSync('.tools/bin/ffmpeg',['-hide_banner','-loglevel','error','-y','-i',v.path,'-af','adelay=180|180,apad','-t',String(duration),'-c:a','pcm_s16le',path]);
v.path=path;v.duration_s=duration;v.words=v.words.map(w=>({...w,start:+(w.start+.18).toFixed(3),end:+(w.end+.18).toFixed(3)}));timing.push({frame:v.frame,start:+start.toFixed(3),duration,voicePad:.18});start+=duration;}
fs.writeFileSync('audio_meta.json',JSON.stringify(meta,null,2));fs.writeFileSync('timing.json',JSON.stringify(timing,null,2));console.log(timing);
