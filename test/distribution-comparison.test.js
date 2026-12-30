import test from 'node:test';
import assert from 'node:assert/strict';
import {shortlistFixture} from '../test-support/shortlist-fixture.js';
import {distributionComparisons,distributionComparisonReport} from '../src/distribution-comparison.js';
function fixture(){const f=shortlistFixture(),sim={samples:{margin:[1,2],players:Object.fromEntries(f.scenario.teams.flatMap(t=>t.players.map(p=>[p.id,{active:[true,true],points:[10,20],rebounds:[3,8],assists:[1,6]}])))}};return {...f,sim};}
test('distribution comparisons use identical main quotes, exclude future/stale/alternate prices and remove mirrored sides',()=>{
 const f=fixture(),at=new Date(f.now).toISOString(),rows=distributionComparisons(f.quotes,f.scenario,f.sim,at,f.now);
 assert.equal(rows.length,3);const p=rows.find(r=>r.family==='player_points');assert.equal(p.incumbentProbability,.78);assert.equal(p.candidateProbability,.5);assert.equal(p.line,18.5);assert.equal(p.selection,'over');
 for(const override of [{providerMarket:'player_points_alternate'},{receivedAt:new Date(f.now+1).toISOString()},{observedAt:new Date(f.now-16*60000).toISOString()},{playerId:'missing'},{period:'first_half'}])assert.equal(distributionComparisons([{...f.quotes[4],...override}],f.scenario,f.sim,at,f.now).length,0);
 assert.equal(distributionComparisons(f.quotes,f.scenario,f.sim,at,Date.parse(f.scenario.start)).length,0);
 assert.equal(distributionComparisons([f.quotes[4],{...f.quotes[4],line:19.5}],f.scenario,f.sim,at,f.now).length,0);
});
test('main-line grading uses linked pregame pairs, same outcomes, and holds unresolved injury evidence',()=>{
 const f=fixture(),at=new Date(f.now).toISOString(),captured=distributionComparisons([f.quotes[4]],f.scenario,f.sim,at,f.now),end=Date.parse(f.scenario.start)+4*3600000,pair={eventId:f.scenario.id,incumbent:{id:'original',createdAt:at,scenario:f.scenario},shadow:{incumbentRunId:'original',createdAt:new Date(f.now+100).toISOString(),scenario:f.scenario,marketComparisons:captured},settledAt:new Date(end).toISOString(),outcome:{eventId:f.scenario.id,start:f.scenario.start,status:'final',complete:true,includesOvertime:true,players:[{id:f.quotes[4].playerId,minutes:30,points:15}]}};
 const report=distributionComparisonReport([pair,pair],{now:end+100});assert.equal(report.families.length,1);assert.equal(report.families[0].decisive,1);assert.equal(report.families[0].incumbentBrier,.78**2);assert.equal(report.families[0].candidateBrier,.25);assert.equal(report.promoted,false);
 assert.equal(distributionComparisonReport([pair],{now:end-1}).families.length,0);
 const held=structuredClone(pair);held.shadow.marketComparisons[0].reviewReasons=['Injury unresolved'];assert.equal(distributionComparisonReport([held],{now:end+1}).held,1);
 const wrong=structuredClone(pair);wrong.shadow.incumbentRunId='other';assert.equal(distributionComparisonReport([wrong],{now:end+1}).families.length,0);
});
