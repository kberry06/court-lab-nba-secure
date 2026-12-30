import {mostProbableSelections} from '../public/top-selections.js';
import {settleMatchedForecast} from './prospective.js';
const average=xs=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;
// Record what the server delivered, including explicit holds. This is evidence of
// delivery, not proof a person viewed or placed a bet on a selection.
export function captureShortlist(store,run,{now=Date.now(),route='Matchup delivery',marketFamily='all',currentQuotes,kind='delivered'}={}){
 const scenario={...run.scenario,availabilityConfirmation:store.cache('availability-check:'+run.scenario.id)?.body||null};
 const shortlist=mostProbableSelections(run.quotes||[],run.summary,scenario,{now,marketFamily,currentQuotes:currentQuotes??store.quotes(scenario.id)});
 if(!scenario.demo&&run.summary.propSummaryVersion===2)store.freezeSelectionExposure?.({decisionVersion:2,variant:JSON.stringify(run.scenario)===JSON.stringify(store.scenario?.(run.scenario.id))?'default':'adjusted',eventId:scenario.id,runId:run.id,start:scenario.start,modelVersion:run.summary.modelVersion,policy:shortlist.policy,route,kind,marketFamily,inputAt:scenario.asOf,injuryReportAt:scenario.availabilityConfirmation?.evidence?.publishedAt||scenario.availabilityEvidence?.publishedAt||null,injurySourceHash:scenario.availabilityConfirmation?.evidence?.sourceSha256||scenario.availabilityEvidence?.sourceSha256||null,holdReason:shortlist.reason||null,selections:shortlist.selections.map(q=>({playerId:q.playerId||null,market:q.market,selection:q.selection,line:q.line,probability:q.modelProbability,price:q.price,providerMarket:q.providerMarket,quoteObservedAt:q.observedAt,quoteReceivedAt:q.receivedAt,period:q.period,includesOvertime:q.includesOvertime,dnpRule:q.dnpRule||null,confidence:q.confidence,distributionValidated:q.distributionValidated===true}))},now);
 return shortlist;
}
export function shortlistReport(records,{now=Date.now(),days=7,readCoverage=null}={}){
 const groups=new Map(),seen=new Set();let invalid=0,duplicates=0;
 // Earliest delivered unfiltered nonempty snapshot per event/version/policy.
 // Automatic generation and filtered views are separate diagnostic counts.
 const eligible=records.filter(r=>r.body?.kind==='delivered'&&r.body.marketFamily==='all'&&r.body.variant==='default').sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
 for(const r of eligible){const b=r.body,key=JSON.stringify([b.eventId,b.modelVersion,b.policy]);
  if(!b.selections.length)continue;
  if(seen.has(key)){duplicates++;continue;}
  if(!Number.isFinite(Date.parse(b.start))||Date.parse(r.createdAt)>=Date.parse(b.start)||Date.parse(r.createdAt)>now||b.selections.some(q=>!Number.isFinite(q.probability)||q.probability<0||q.probability>1||!Number.isFinite(q.price)||q.price<=1||!Number.isFinite(Date.parse(q.quoteObservedAt))||Date.parse(q.quoteObservedAt)>Date.parse(r.createdAt)||Date.parse(r.createdAt)-Date.parse(q.quoteObservedAt)>15*60000)){invalid++;continue;}
  seen.add(key);const groupKey=JSON.stringify([b.modelVersion,b.policy]);if(!groups.has(groupKey))groups.set(groupKey,{modelVersion:b.modelVersion,policy:b.policy,games:0,selections:[]});const g=groups.get(groupKey);g.games++;
  for(const q of b.selections){let result={status:'unresolved',reason:'Awaiting verified complete outcome'};
   if(r.outcome&&Date.parse(r.receivedAt)<=now)try{result=settleMatchedForecast({...q,eventId:b.eventId,start:b.start,family:q.market},r.outcome);}catch{result={status:'unresolved',reason:'Outcome requires review'};}
   g.selections.push({...q,eventId:b.eventId,result});
  }
 }
 const models=[...groups.values()].map(g=>{const decisive=g.selections.filter(q=>['win','loss'].includes(q.result.status));return {modelVersion:g.modelVersion,policy:g.policy,games:g.games,settledGames:new Set(decisive.map(q=>q.eventId)).size,selections:g.selections.length,decisive:decisive.length,wins:decisive.filter(q=>q.result.status==='win').length,losses:decisive.filter(q=>q.result.status==='loss').length,pushes:g.selections.filter(q=>q.result.status==='push').length,voids:g.selections.filter(q=>q.result.status==='void').length,unresolved:g.selections.filter(q=>q.result.status==='unresolved').length,hitRate:average(decisive.map(q=>Number(q.result.status==='win'))),averageProbability:average(decisive.map(q=>q.probability)),brier:average(decisive.map(q=>(q.probability-Number(q.result.status==='win'))**2))};});
 return {generatedAt:new Date(now).toISOString(),days,readCoverage,models,decisions:records.length,delivered:eligible.length,held:eligible.filter(r=>!r.body.selections.length).length,generated:records.filter(r=>r.body?.kind==='generated').length,invalid,duplicates,promoted:false,scope:'First nonempty unfiltered shortlist delivered per game/model/policy; no reconstruction of older cards. Related selections are correlated. Generated decisions and holds are counted separately. Delivery does not prove viewing or betting. No 80% hit-rate claim.'};
}
