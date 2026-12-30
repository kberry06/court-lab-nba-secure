// Development replay of previously inspected seasons. Never applies live fits.
import {readFile,writeFile} from 'node:fs/promises';
import {simulate} from '../src/model.js';
import {defaultCountChallenger} from '../src/count-challenger.js';
import {fitCountModel} from '../src/player-count-model.js';
import {roleMinuteBudget} from '../src/rotation-minutes.js';
const input=JSON.parse(await readFile(new URL('../data/generated/count-replay-inputs.json',import.meta.url),'utf8'));
const avg=xs=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;
const tilt=(scenario,alpha)=>({...scenario,teams:scenario.teams.map(t=>({...t,players:t.players.map(p=>({...p,roleMinutes:Math.min(48,Math.max(0,(p.roleMinutes??p.minutes)*Math.pow(Math.max(1,p.roleMinutes??p.minutes)/24,alpha)))}))}))});
function fitTilt(tasks){
 const choices=[0,.1,.2,.3,.4,.5].map(alpha=>{const errors=[];for(const t of tasks){const s=tilt(t.standard.incumbent,alpha),actual=new Map(t.actual.map(p=>['espn:player:'+p.playerId,p]));for(const team of s.teams){const m=roleMinuteBudget(team.players.map(p=>p.roleMinutes),team.players.map(p=>p.availability>0));team.players.forEach((p,i)=>{const a=actual.get(p.id);if(a?.minutes>0)errors.push(Math.abs(m[i]-a.minutes));});}}return {alpha,mae:avg(errors),n:errors.length};});
 return choices.sort((a,b)=>a.mae-b.mae||a.alpha-b.alpha)[0];
}
const metrics=['minutes','points','rebounds','assists'];
function measure(sim,actual){const rows=[];const index=new Map(actual.map(p=>['espn:player:'+p.playerId,p]));for(const p of sim.players){const a=index.get(p.id);if(!a||a.minutes<=0)continue;for(const k of metrics){const f=p.conditional[k];if(!Number.isFinite(f.mean)||!Number.isFinite(a[k]))continue;rows.push({playerId:p.id,metric:k,error:f.mean-a[k],covered:Number(a[k]>=f.p10&&a[k]<=f.p90),intervalScore80:f.p90-f.p10+10*Math.max(0,f.p10-a[k])+10*Math.max(0,a[k]-f.p90)});}}return rows;}
const tasks=input.tasks.filter(t=>t.game.season>=2022),rows=[],fits=[];
for(const [i,t] of tasks.entries()){
 const earlier=input.tasks.filter(q=>q.game.season<t.game.season),fit=fitTilt(earlier),rates=input.rateRows.filter(r=>r.season<t.game.season),last=rates.map(r=>r.date).sort().at(-1),artifact=fitCountModel(rates,{trainingLastSettledAt:new Date(Date.parse(last)+86400000).toISOString()}),s=t.standard.incumbent,seed=(637+t.game.id)>>>0;
 const baseline=simulate(s,{seed}),candidate=defaultCountChallenger(s,baseline,artifact,{seed:seed^7381}),minute=simulate(tilt(s,fit.alpha),{seed});
 for(const [model,sim] of [['live',baseline],['defaultCount',candidate],['minuteTilt',minute]])rows.push(...measure(sim,t.actual).map(r=>({...r,model,eventId:t.game.id,season:t.game.season})));
 fits.push({eventId:t.game.id,season:t.game.season,priorGames:earlier.length,...fit});console.log(`Default-minute distribution and role tilt replay ${i+1}/${tasks.length}`);
}
const models=Object.fromEntries(['live','defaultCount','minuteTilt'].map(model=>[model,Object.fromEntries(metrics.map(metric=>{const rs=rows.filter(r=>r.model===model&&r.metric===metric);return [metric,{n:rs.length,mae:avg(rs.map(r=>Math.abs(r.error))),bias:avg(rs.map(r=>r.error)),coverage80:avg(rs.map(r=>r.covered)),intervalScore80:avg(rs.map(r=>r.intervalScore80))}];}))]));
for(const model of ['defaultCount','minuteTilt'])for(const metric of metrics){const keys=m=>rows.filter(r=>r.model===m&&r.metric===metric).map(r=>r.eventId+':'+r.playerId).sort().join(',');if(keys(model)!==keys('live'))throw new Error('Unequal paired cohort');}
const result={sourceHashes:input.sourceHashes,generatedAt:new Date().toISOString(),games:tasks.length,models,fits,promoted:false,limitations:['Previously inspected regular-season archive and prior-roster proxies; this is development research, not untouched validation.','Each test season uses count parameters and role-tilt choice from earlier seasons only. Role tilt fits deterministic minute error; final results evaluate 10,000 draws and allocated player statistics.','Same observed positive-minute cohort, missing records excluded. Actual minutes are outcomes, never forecast inputs.','No historical main-line quotes or verified pregame injury archive. Wider intervals do not establish main-line calibration or ROI.','No automatic promotion; prospective same-input performance and no point-error regression are required.']};
await writeFile(new URL('../default-count-research-artifact.json',import.meta.url),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({games:result.games,models},null,2));
