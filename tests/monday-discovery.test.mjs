import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {validateResearch} from '../scripts/research-validation.mjs';
import {validConditions, checkConditions} from '../dist/matching.mjs';
import {upcomingWindows} from '../dist/deadlines.mjs';
import {auditCatalog, auditInput, beforeDiscovery, inputBeforeDiscovery, discoveryArchive} from './helpers/audit-revisions.mjs';
import {catalogBeforeFreshness,december7Catalog,inputBeforeFreshness,latestDiscoveryArchive,undoCodeSupply} from './helpers/freshness-2026-12-03.mjs';

const read = path => JSON.parse(fs.readFileSync(new URL('../'+path, import.meta.url)));
const canonical = v => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])) : v;
const hash = v => createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
const catalog=auditCatalog(read('dist/data/funders.json'));
const proposals=read('research/discovery-2026-11-09.json');
const archive=read('research/maintenance-history/monday-discovery-2026-11-09/preservation.json');
const schema=read('dist/data/enrichment.schema.json');

test('December 21 calls preserve date uncertainty and require manual eligibility checks', () => {
  const {fundAdditions,conditionAdditions,intakeAdditions}=read('research/maintenance-history/discovery-2026-12-21/preservation.json');
  const [gem,ghana]=fundAdditions.map(({fund,enrichment})=>{
    validateResearch(enrichment,schema);
    const [program]=enrichment.programs;
    assert.equal(program.application.deadlineInstant,null);
    const checks=checkConditions({},fund.id,program.id,conditionAdditions,'2026-12-21');
    assert.equal(checks.length,program.applicants.requirements.length);
    assert.ok(checks.every(check=>check.outcome==='needs_confirmation'));
    return program;
  });
  assert.equal(gem.application.closesOn,'2026-12-31');
  assert.deepEqual([gem.award.currency,gem.award.min,gem.award.max],['USD',2500,20000]);
  assert.equal(ghana.application.closesOn,'2027-01-20');
  assert.match(ghana.application.note,/January 19/);
  assert.deepEqual(ghana.geography.applicantCountries,['GH']);
  assert.deepEqual([ghana.award.currency,ghana.award.max],['GHS',1150000]);
  assert.equal(intakeAdditions.length,4);
  assert.ok(intakeAdditions.every(item=>item.status==='non-cash-program' && !item.programs.length));
});

test('November 30 discovery preserves prior records and uses the exact CodeSupply cutoff', () => {
  const current=read('dist/data/funders.json');
  const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
  assert.equal(digest(catalogBeforeFreshness(current).funds),latestDiscoveryArchive.priorCatalogFundsSha256);
  assert.equal(digest(inputBeforeFreshness('research/supplemental-funders.json',read('research/supplemental-funders.json'))),latestDiscoveryArchive.priorManifestSha256);
  assert.equal(digest(inputBeforeFreshness('research/history-intake.json',read('research/history-intake.json'))),latestDiscoveryArchive.priorIntakeSha256);
  assert.equal(digest(inputBeforeFreshness('research/program-conditions.json',read('research/program-conditions.json'))),latestDiscoveryArchive.priorConditionsSha256);
  const fund=current.funds.find(f=>f.id===latestDiscoveryArchive.fundId);
  validateResearch(fund.enrichment,schema);
  const id=latestDiscoveryArchive.addition.program.id;
  const conditions=read('dist/data/program-conditions.json');
  assert.ok(validConditions(conditions,current.funds));
  const checks=checkConditions({},fund.id,id,conditions.conditions,'2026-11-30');
  assert.equal(checks.length,latestDiscoveryArchive.addition.program.applicants.requirements.length);
  assert.ok(checks.every(c=>c.outcome==='needs_confirmation'));
  assert.ok(upcomingWindows([fund],new Date('2027-01-03T10:59:59Z'),21).some(w=>w.program.id===id));
  assert.ok(!upcomingWindows([fund],new Date('2027-01-03T11:00:01Z'),21).some(w=>w.program.id===id));
  // A later Restack revision covers the entire NLnet record. Check each
  // preservation boundary at its own point in the history.
  const historical=december7Catalog(current).funds.find(f=>f.id===fund.id);
  historical.enrichment.programs.find(p=>p.id===id).award.max=1;
  assert.throws(()=>undoCodeSupply(historical),/CodeSupply addition/);
  fund.enrichment.programs.find(p=>p.id===id).award.max=1;
  assert.throws(()=>catalogBeforeFreshness(current),/freshness may only change the archived fund record/);
});

test('November 23 discovery preserves all prior records and expires the new Casa window', () => {
  const current=read('dist/data/funders.json');
  const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
  assert.equal(digest(beforeDiscovery(current).funds),discoveryArchive.priorCatalogFundsSha256);
  assert.equal(digest(inputBeforeDiscovery('research/supplemental-funders.json',inputBeforeFreshness('research/supplemental-funders.json',read('research/supplemental-funders.json')))),discoveryArchive.priorManifestSha256);
  const fund=catalogBeforeFreshness(current).funds.find(f=>f.id===discoveryArchive.fundId);
  validateResearch(fund.enrichment,schema);
  const id=discoveryArchive.addition.program.id;
  assert.ok(upcomingWindows([fund],new Date('2026-11-24T12:00:00Z'),21).some(w=>w.program.id===id));
  assert.ok(!upcomingWindows([fund],new Date('2026-11-26T21:00:01Z'),21).some(w=>w.program.id===id));
  const corrupt=structuredClone(current);
  corrupt.funds.find(f=>f.id===fund.id).enrichment.programs[0].award.max=1;
  assert.throws(()=>beforeDiscovery(corrupt),/freshness may only change/);
});

test('Monday research preserves all 699 full records and every prior program/source revision', () => {
  assert.equal(proposals.status,'verified-proposals-not-applied');
  assert.deepEqual(catalog.funds.map(f=>f.id),Object.keys(archive.sha256ById));
  for(const fund of catalog.funds) assert.equal(hash(fund),archive.sha256ById[fund.id],fund.id);
  assert.equal(hash(auditInput('research/supplemental-funders.json')),archive.priorManifestSha256);
  assert.deepEqual(catalog.funds.slice(0,593).map(f=>f.id),read('research/source-record-ids.json'));
  for(const [id,prior] of Object.entries(archive.priorRecords)) {
    assert.equal(hash(prior),archive.sha256ById[id]);
    assert.deepEqual(prior,catalog.funds.find(f=>f.id===id));
  }
});

test('proposed additions fit existing identities, schemas and screening without mutating the catalog', () => {
  const funds=structuredClone(catalog.funds);
  const keys=new Set();
  for(const row of proposals.programAdditions) {
    const fund=funds.find(f=>f.id===row.sourceRecordId);
    assert.ok(fund,'existing funder identity');
    const key=fund.id+'::'+row.program.id;
    assert.ok(!keys.has(key));keys.add(key);
    assert.ok(!fund.enrichment.programs.some(p=>p.id===row.program.id));
    fund.enrichment.programs.push(row.program);
    for(const source of row.sources) if(!fund.enrichment.sources.some(s=>s.url===source.url)) fund.enrichment.sources.push(source);
    validateResearch(fund.enrichment,schema);
    assert.equal(row.proposedConditions.length,row.program.applicants.requirements.length);
    for(const req of row.program.applicants.requirements) assert.ok(row.proposedConditions.some(c=>c.requirement===req));
    assert.ok(row.program.unknowns.length);
  }
  const conditions={version:1,checkedOn:'2026-11-09',conditions:proposals.programAdditions.flatMap(r=>r.proposedConditions)};
  assert.ok(validConditions(conditions,funds));
  for(const row of proposals.programAdditions) {
    const checks=checkConditions({},row.sourceRecordId,row.program.id,conditions.conditions,'2026-11-09');
    assert.ok(checks.length);
    assert.ok(checks.every(c=>c.outcome!=='self_reported'));
  }
  assert.equal(keys.size,4);
  assert.equal(funds.find(f=>f.id==='local-nlnet').enrichment.programs.find(p=>p.id==='nlnet-restack').application.deadlineInstant,'2026-11-03T11:00:00Z');
});

test('proposed windows keep unknown cutoffs and distinguish pools from individual awards', () => {
  const programs=new Map(proposals.programAdditions.map(r=>[r.program.id,r.program]));
  const next=programs.get('nlnet-restack-call2-2027');
  const funds=[{id:'local-nlnet',sourceWarnings:[],enrichment:{programs:[next]}}];
  assert.equal(next.application.deadlineInstant,'2027-01-03T11:00:00Z');
  assert.ok(!upcomingWindows(funds,new Date('2026-11-02T12:00:00Z'),90).length);
  assert.equal(upcomingWindows(funds,new Date('2026-11-09T17:00:00Z'),90).length,1);
  assert.ok(!upcomingWindows(funds,new Date('2027-01-03T11:00:01Z'),90).length);
  assert.equal(programs.get('funbio-articulacao-institucional-11-2026').application.deadlineInstant,'2026-12-05T02:45:00Z');
  for(const id of ['funbio-tcsa-porto-sul-10-2026','cdfw-golden-mussel-delta-2026']) {
    assert.equal(programs.get(id).application.deadlineInstant,null);
    assert.equal(programs.get(id).award.max,null);
  }
});

test('Monday coverage separates attempts, successful field checks and unapplied proposals', () => {
  const log=read('research/maintenance-review-log.json');
  const run=log.runs.find(r=>r.id===proposals.runId);
  assert.ok(run);
  assert.equal(run.priorCoverage.historyPending,0);
  assert.equal(run.sources.length,29);
  assert.equal(new Set(run.sources.map(s=>s.url)).size,29);
  for(const [key,predicate] of Object.entries({retrieved:s=>s.retrieval==='retrieved',retrievalFailed:s=>s.retrieval==='failed',verified:s=>s.review==='verified',reviewedNoTerms:s=>s.review==='reviewed-no-terms',failed:s=>s.review==='failed'}))
    assert.equal(run.sourceCounts[key],run.sources.filter(predicate).length,key);
  for(const source of run.sources) {
    if(source.review==='verified') {assert.ok(source.fields.length);assert.equal(source.verifiedOn,'2026-11-09');}
    else {assert.deepEqual(source.fields,[]);assert.equal(source.verifiedOn,null);}
  }
  assert.equal(log.entries.filter(e=>e.runId===run.id).length,run.sources.length);
  assert.deepEqual(run.appliedAdditions,[]);
  assert.deepEqual(run.appliedRevisions,[]);
  assert.equal(run.proposedAdditions.length,4);
  assert.deepEqual(run.inspectedPrUrls,[9,3].map(n=>'https://github.com/regen-commons/weave/pull/'+n));
});


test('December 3 targeted discovery retains the ACT round and keeps verified program terms', () => {
  const {funds}=read('dist/data/funders.json');
  const programs=id=>funds.find(f=>f.id===id).enrichment.programs;
  const [marin]=programs('local-marin-cultural-association');
  assert.equal(marin.application.deadlineInstant,'2026-12-05T01:00:00Z');
  assert.equal(marin.applicants.fiscalSponsorship,'accepted');
  assert.equal(marin.award.min,10000);
  const [prior,act]=programs('recHkD4BDnZUV7FSg');
  assert.equal(prior.id,'act-foundation-2026-grants');
  assert.equal(prior.application.route,'closed');
  assert.equal(act.application.deadlineInstant,'2026-12-20T22:59:00Z');
  assert.equal(act.award.max,null);
  assert.equal(act.award.currency,null);
  const [rele]=programs('local-rele-arts-foundation');
  assert.equal(rele.application.route,'rolling');
  assert.deepEqual(rele.geography.workCountries,['NG']);
  assert.equal(rele.award.currency,null);
  assert.match(rele.award.note,/monthly stipend/);
  const {cells}=read('research/search-coverage.json');
  for(const theme of ['community-energy-digital-inclusion','culture-community-education']) {
    const cell=cells.find(row=>row.id===theme+'/NG');
    assert.deepEqual(cell.forms,{financial:'2026-12-03',material:'2026-12-03'});
  }
});
