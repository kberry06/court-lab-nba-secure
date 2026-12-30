import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.js';
import {captureShortlist,shortlistReport} from '../src/selection-audit.js';
import {shortlistFixture} from '../test-support/shortlist-fixture.js';
test('matchup delivery and generated decisions persist separately, deduplicate and retain holds',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nba-decisions-')),store=openStore(dir),f=shortlistFixture(),run={id:'run-1',scenario:f.scenario,summary:f.result,quotes:f.quotes};
 try{store.saveScenario(f.scenario);store.importQuotes(f.quotes);store.freezeSelectionExposure({runId:'invalid',start:'bad',selections:[{}]},f.now);assert.equal(store.selectionExposureStats('0000').snapshots,0);
  const ranked=captureShortlist(store,run,{now:f.now});assert.equal(ranked.selections.length,4);captureShortlist(store,run,{now:f.now+1});assert.equal(store.selectionExposureStats('0000').snapshots,1);
  captureShortlist(store,run,{now:f.now,kind:'generated'});assert.equal(store.selectionExposureStats('0000').snapshots,2);
  const stale=f.now+4*3600000;captureShortlist(store,run,{now:stale});const records=store.shortlistRecords({at:stale,days:7});assert.equal(records.length,3);assert.equal(records.filter(r=>!r.body.selections.length).length,1);
  const report=shortlistReport(records,{now:stale});assert.equal(report.generated,1);assert.equal(report.held,1);assert.equal(report.models[0].unresolved,4);assert.equal(report.models[0].hitRate,null);
  captureShortlist(store,run,{now:Date.parse(f.scenario.start)});assert.equal(store.selectionExposureStats('0000').snapshots,3);
 }finally{store.db.close();rmSync(dir,{recursive:true});}
});
test('shortlist grading freezes first delivered main lines, separates DNP/missing/push and model versions',()=>{
 const createdAt='2026-12-01T00:00:00Z',start='2026-12-01T01:00:00Z',q=(playerId,line)=>({playerId,market:'player_points',selection:'over',line,probability:.8,price:1.9,quoteObservedAt:createdAt,dnpRule:'void'}),body={eventId:'game',modelVersion:'v1',policy:'p1',variant:'default',kind:'delivered',marketFamily:'all',start,selections:[q('win',10.5),q('dnp',10.5),q('missing',10.5),q('push',10)]},outcome={eventId:'game',start,status:'final',complete:true,includesOvertime:true,players:[{id:'win',minutes:30,points:11},{id:'dnp',minutes:0,didNotPlay:true},{id:'push',minutes:30,points:10}]},r={body,createdAt,outcome,receivedAt:'2026-12-01T04:00:00Z'},now=Date.parse('2026-12-02T00:00:00Z');
 const result=shortlistReport([r,{...r,createdAt:'2026-12-01T00:01:00Z',body:{...body,selections:[q('win',20.5)]}},{...r,body:{...body,modelVersion:'v2'}},{...r,body:{...body,kind:'generated'}},{...r,body:{...body,variant:'adjusted'}}],{now});
 assert.equal(result.models.length,2);assert.equal(result.duplicates,1);const model=result.models[0];assert.equal(model.wins,1);assert.equal(model.losses,0);assert.equal(model.voids,1);assert.equal(model.pushes,1);assert.equal(model.unresolved,1);assert.equal(model.hitRate,1);assert.equal(result.promoted,false);
 assert.equal(shortlistReport([{...r,receivedAt:'2026-12-03T00:00:00Z'}],{now}).models[0].unresolved,4);
 assert.equal(shortlistReport([{...r,createdAt:start}],{now}).invalid,1);
});
