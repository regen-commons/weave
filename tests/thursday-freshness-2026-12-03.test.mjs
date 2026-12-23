import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {freshnessPlan} from '../scripts/research-plan.mjs';
import {loadRevisions} from '../scripts/revision-history.mjs';
import {upcomingWindows} from '../dist/deadlines.mjs';
import {december7Catalog,freshnessRevisions,catalogBeforeFreshness,catalogWithoutCodeSupply} from './helpers/freshness-2026-12-03.mjs';

const read=path=>JSON.parse(fs.readFileSync(new URL('../'+path,import.meta.url)));
const current=read('dist/data/funders.json');
const catalog=december7Catalog(current);
const before=catalogBeforeFreshness(current);
const refreshed=catalogWithoutCodeSupply(current);
const log=read('research/maintenance-review-log.json');
const run=log.runs.find(r=>r.id==='thursday-freshness-2026-12-03');
const entries=log.entries.filter(e=>e.runId===run.id);
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'
  ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const hash=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
const program=(data,fundId,programId)=>data.funds.find(f=>f.id===fundId)?.enrichment.programs.find(p=>p.id===programId);
const byProgram=id=>catalog.funds.flatMap(f=>f.enrichment.programs).find(p=>p.id===id);

test('December freshness preserves every baseline identity, full revision, source and whole-record date',()=>{
  assert.equal(hash(before.funds),'8c19afd03059e2f1b03125362dbbb4a72147939b39940ac8fe047a25aa6abd10');
  assert.equal(freshnessRevisions.length,38);
  assert.equal(before.funds.length,699);
  assert.deepEqual(catalog.funds.slice(0,593).map(f=>f.id),read('research/source-record-ids.json'));
  for(const prior of before.funds) {
    const current=refreshed.funds.find(f=>f.id===prior.id);
    assert.equal(current.verifiedOn,prior.verifiedOn,prior.id);
    assert.equal(current.enrichment.researchedOn,prior.enrichment.researchedOn,prior.id);
    assert.deepEqual(current.enrichment.programs.map(p=>p.id),prior.enrichment.programs.map(p=>p.id),prior.id);
    assert.deepEqual(current.enrichment.sources.slice(0,prior.enrichment.sources.length),prior.enrichment.sources,prior.id);
  }
  for(const r of freshnessRevisions) {
    assert.equal(r.reviewedOn,'2026-12-03');
    assert.deepEqual(r.beforeProgram,r.priorFundRecord.enrichment.programs.find(p=>p.id===r.programId));
    assert.deepEqual(program(catalog,r.fundId,r.programId),r.afterProgram);
  }
});

test('coverage follows all 52 priorities then 125 oldest due without turning failures into verification',()=>{
  const priorLog={...log,entries:log.entries.slice(0,run.preservation.priorLogEntries),runs:log.runs.slice(0,run.preservation.priorRuns)};
  const plan=freshnessPlan({catalog:before,log:priorLog,intervals:read('research/review-intervals.json'),asOf:'2026-12-03'});
  assert.equal(plan.priority.length,52);
  assert.equal(plan.oldestDue.length,125);
  assert.deepEqual(entries.map(e=>e.recordKey),[...plan.priority,...plan.oldestDue].map(r=>r.id));
  assert.deepEqual(entries.map(e=>e.recordKey),run.plan.orderedRecordKeys);
  assert.equal(entries.filter(e=>e.result==='partial').length,122);
  assert.equal(entries.filter(e=>e.result==='failed').length,27);
  assert.equal(entries.filter(e=>e.result==='reviewed-no-terms').length,27);
  assert.equal(entries.filter(e=>e.result==='unresolved-identity').length,1);
  for(const e of entries) {
    assert.equal(e.verifiedOn,null);
    assert.equal(e.fieldVerifiedOn,e.fields.length?'2026-12-03':null);
    if(e.result!=='partial') {
      assert.deepEqual(e.fields,[]);
      assert.deepEqual(program(catalog,e.fundId,e.programId),program(before,e.fundId,e.programId),e.recordKey);
    }
  }
});

test('extensions appear in upcoming windows with only published exact cutoffs',()=>{
  const expected=[
    ['d-prize-2026','2026-12-06',null],
    ['climate-smart-communities-initiative2027','2026-12-18',null],
    ['people-powered-cda-2027','2026-12-04','2026-12-04T23:59:00Z'],
    ['seed-grants-2026-cycle','2026-12-07',null],
    ['thrive-grants-2026-cycle','2026-12-07',null],
  ];
  const windows=upcomingWindows(catalog.funds,new Date('2026-12-03T12:00:00Z'),21);
  for(const [id,date,instant] of expected) {
    const p=byProgram(id);
    assert.deepEqual([p.application.route,p.application.closesOn,p.application.deadlineInstant],['open',date,instant]);
    assert.ok(windows.some(w=>w.program.id===id),id);
  }
  assert.match(byProgram('d-prize-2026').application.note,/register/);
  assert.ok(!upcomingWindows(catalog.funds,new Date('2026-12-04T23:59:00Z'),21).some(w=>w.program.id==='people-powered-cda-2027'));
  assert.equal(byProgram('iki-small-grants-2027').application.route,'open');
  assert.equal(byProgram('iki-small-grants-2027').application.deadlineInstant,'2027-01-08T22:59:00Z');
  assert.match(byProgram('iki-small-grants-2027').application.note,/funding approval/);
  assert.equal(byProgram('susan-t-buffett-scholarship').application.route,'open');
});

test('29 retired periods retain award terms and cannot remain upcoming application windows',()=>{
  const closed=freshnessRevisions.filter(r=>r.afterProgram.application.route==='closed');
  assert.equal(closed.length,29);
  const windows=upcomingWindows(catalog.funds,new Date('2026-12-03T12:00:00Z'),365);
  const conditions=read('dist/data/program-conditions.json').conditions;
  // A later revision may open a new round, with its own conditions.
  const history=loadRevisions(new URL('../',import.meta.url));
  const revisedLater=new Set(history.slice(history.findIndex(r=>r.id===freshnessRevisions.at(-1).id)+1).map(r=>r.programId));
  for(const r of closed) {
    const expected={...r.beforeProgram.award};
    if(expected.basis==='current_offer') expected.basis='historical';
    assert.deepEqual(r.afterProgram.award,expected,r.id);
    assert.deepEqual(r.afterProgram.applicants,r.beforeProgram.applicants,r.id);
    assert.ok(!windows.some(w=>w.fund.id===r.fundId&&w.program.id===r.programId),r.id);
    assert.ok(revisedLater.has(r.programId)||!conditions.some(c=>c.fundId===r.fundId&&c.programId===r.programId),r.id);
    assert.ok(r.sources.length>0);
  }
});
