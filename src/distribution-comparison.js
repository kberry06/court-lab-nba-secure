import {priceQuote} from './odds.js';
import {settleMatchedForecast} from './prospective.js';
import {availabilityHolds} from '../public/availability.js';
const main={player_points:'player_points',player_rebounds:'player_rebounds',player_assists:'player_assists',player_points_rebounds_assists:'player_pra',player_points_assists:'player_pa',player_rebounds_assists:'player_ra',player_points_rebounds:'player_pr'};
const avg=xs=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;
export function distributionComparisons(quotes,scenario,candidate,incumbentAt,now=Date.now()){
 const cutoff=Date.parse(incumbentAt),groups=new Map();if(!Number.isFinite(cutoff)||cutoff>now||now>=Date.parse(scenario.start)||scenario.demo)return [];
 for(const q of quotes){if(q.source!=='the-odds-api'||q.ingestMethod!=='approved-provider'||q.bookmaker!=='sportsbet'||main[q.providerMarket]!==q.market||q.eventId!==scenario.id||q.dnpRule!=='void'||q.period!=='full_game'||q.includesOvertime!==true||!candidate.samples.players[q.playerId]||!Number.isFinite(q.line)||!Number.isFinite(q.price)||q.price<=1||!['over','under'].includes(q.selection)||!Number.isFinite(q.modelProbability)||q.modelProbability<0||q.modelProbability>1||![q.observedAt,q.receivedAt].every(t=>Number.isFinite(Date.parse(t))&&Date.parse(t)<=cutoff)||now-Date.parse(q.observedAt)>15*60000)continue;
  const key=JSON.stringify([q.playerId,q.market]),old=groups.get(key),at=Date.parse(q.observedAt);if(!old||at>old.at)groups.set(key,{at,quotes:[q]});else if(old.at===at)old.quotes.push(q);
 }
 const out=[];for(const g of groups.values()){if(new Set(g.quotes.map(q=>q.line)).size!==1)continue;const q=g.quotes.find(q=>q.selection==='over')||g.quotes[0],priced=priceQuote(q,candidate,scenario,now);if(!Number.isFinite(priced.modelProbability))continue;
  out.push({eventId:scenario.id,start:scenario.start,playerId:q.playerId,family:q.market,selection:q.selection,line:q.line,price:q.price,dnpRule:q.dnpRule,quoteObservedAt:q.observedAt,quoteReceivedAt:q.receivedAt,incumbentAt,capturedAt:new Date(now).toISOString(),incumbentProbability:q.modelProbability,candidateProbability:priced.modelProbability,bookFairProbability:q.bookFairProbability??null,reviewReasons:availabilityHolds(scenario,now)});
 }return out;
}
export function distributionComparisonReport(pairs,{now=Date.now()}={}){
 const seen=new Set(),rows=[];let held=0;
 for(const p of pairs){if(seen.has(p.eventId)||!p.incumbent||p.shadow.incumbentRunId!==p.incumbent.id||p.incumbent.scenario.asOf!==p.shadow.scenario.asOf||Date.parse(p.incumbent.createdAt)>=Date.parse(p.incumbent.scenario.start)||Date.parse(p.shadow.createdAt)>=Date.parse(p.shadow.scenario.start))continue;
  if(!p.shadow.marketComparisons?.length)continue;seen.add(p.eventId);
  for(const c of p.shadow.marketComparisons){if(c.eventId!==p.eventId||c.incumbentAt!==p.incumbent.createdAt||Date.parse(c.capturedAt)>Date.parse(p.shadow.createdAt))continue;if(c.reviewReasons.length){held++;continue;}if(!p.outcome||!p.settledAt||Date.parse(p.settledAt)>now)continue;
   let result;try{result=settleMatchedForecast(c,p.outcome);}catch{continue;}rows.push({...c,result});
  }
 }
 return {promoted:false,held,families:[...new Set(rows.map(r=>r.family))].map(family=>{const rs=rows.filter(r=>r.family===family),ds=rs.filter(r=>['win','loss'].includes(r.result.status)),loss=(key)=>avg(ds.filter(r=>Number.isFinite(r[key])).map(r=>(r[key]-Number(r.result.status==='win'))**2));return {family,games:new Set(ds.map(r=>r.eventId)).size,decisive:ds.length,incumbentBrier:loss('incumbentProbability'),candidateBrier:loss('candidateProbability'),bookmakerBrier:loss('bookFairProbability'),voids:rs.filter(r=>r.result.status==='void').length,pushes:rs.filter(r=>r.result.status==='push').length};}),scope:'Research only. Exact same saved provider main line and price, one side per player/family; no alternate lines or retrospective probability reconstruction. First captured pair per event. Related selections remain correlated. No calibration promotion.'};
}
