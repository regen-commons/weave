import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {deadlinePlan, discoveryPlan, freshnessPlan} from '../scripts/research-plan.mjs';
import {nameProblems} from '../scripts/research-validation.mjs';
import {loadRevisions} from '../scripts/revision-history.mjs';

const read = path => JSON.parse(fs.readFileSync(new URL('../'+path, import.meta.url)));
const text = path => fs.readFileSync(new URL('../'+path, import.meta.url), 'utf8');
const registry = read('research/discovery-sources.json');
const coverage = read('research/search-coverage.json');
const intervals = read('research/review-intervals.json');
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const cellIds = new Set(coverage.themes.flatMap(theme => coverage.places.map(place => theme.id+'/'+place.id)));

test('public feed adapters, retries, matching and offline evidence boundaries', () => {
  execFileSync('python3',['tests/discover_feeds_test.py'],{cwd:new URL('../', import.meta.url)});
});

test('December 16 priority revisions keep superseded terms and retire obsolete checks', () => {
  const log = read('research/maintenance-review-log.json');
  const run = log.runs.find(r=>r.id==='priority-review-2026-12-16');
  const entries = log.entries.filter(e=>e.runId===run.id);
  assert.deepEqual(entries.map(e=>e.recordKey),run.plan.orderedRecordKeys);
  assert.equal(new Set(entries.map(e=>e.recordKey)).size,37);
  assert.ok(entries.every(e=>e.verifiedOn===null));
  for(const e of entries.filter(e=>e.retrieval==='failed')) {
    assert.equal(e.fieldVerifiedOn,null);
    assert.deepEqual(e.fields,[]);
  }
  const archived=new Map(loadRevisions(new URL('../', import.meta.url)).map(r=>[r.id,r]));
  const revisions=run.appliedRevisions.map(id=>archived.get(id));
  const retired=revisions.filter(r=>r.afterProgram.application.route==='closed');
  assert.equal(retired.length,18);
  for(const r of retired) {
    assert.equal(r.beforeProgram.application.closesOn,r.afterProgram.application.closesOn);
    assert.deepEqual(r.screening,{conditions:[],rules:[]});
    assert.notEqual(r.afterProgram.award.basis,'current_offer');
  }
  const act=revisions.find(r=>r.programId==='act-foundation-2027-scale-up-grants');
  assert.equal(act.beforeProgram.application.deadlineInstant,'2026-12-18T22:59:00Z');
  assert.equal(act.afterProgram.application.deadlineInstant,'2026-12-20T22:59:00Z');
  assert.equal(act.sources.length,2);
});

test('December 24 records the weekly batch once and applies only the revisions that were rechecked', () => {
  const log = read('research/maintenance-review-log.json');
  const run = log.runs.find(r => r.id === 'thursday-freshness-2026-12-24');
  const entries = log.entries.filter(e => e.runId === run.id);
  const {orderedRecordKeys, dailyHandoffKeys, relatedRecordKeys} = run.plan;
  assert.deepEqual(entries.map(e => e.recordKey), [...orderedRecordKeys, ...dailyHandoffKeys, ...relatedRecordKeys]);
  assert.equal(new Set(entries.map(e => e.recordKey)).size, 213);
  const previous = new Set(log.entries.filter(e => e.runId === 'thursday-freshness-2026-12-17').map(e => e.recordKey));
  const batch = orderedRecordKeys.slice(run.plan.priority);
  assert.equal(batch.length, 125);
  assert.equal(batch.filter(key => previous.has(key)).length, 50);
  for (const e of entries) {
    assert.equal(e.runType, 'thursday-freshness');
    assert.equal(e.verifiedOn, null);
    assert.equal(e.fieldVerifiedOn, e.result === 'partial' ? run.localDate : null);
    assert.equal(e.fields.length > 0, e.result === 'partial');
    assert.ok(e.sourceUrls.length && DATE.test(e.nextReviewOn));
  }
  const history = loadRevisions(new URL('../', import.meta.url));
  const changes = history.filter(r => run.appliedRevisions.includes(r.id));
  assert.equal(changes.length, 31);
  assert.equal(run.heldRevisions.length, 5);
  assert.ok(history.every(r => !run.heldRevisions.includes(r.id)));
  for (const r of changes) {
    const e = entries.find(item => item.fundId === r.fundId && item.programId === r.programId);
    assert.equal(e.result, 'partial');
    assert.ok(r.sources.every(s => s.checkedOn === run.localDate && e.sourceUrls.includes(s.url)));
  }
  const change = id => changes.find(r => r.programId === id);
  const requirements = change('pragati-ai-for-impact-seed-2027').screening.conditions.map(c => c.requirement);
  assert.ok(requirements.some(r => r.includes('full-time founder')));
  assert.ok(requirements.every(r => !/crore|years old/.test(r)));
  assert.equal(change('seabury-community-grants-chicago').afterProgram.application.route, 'restricted');
  assert.equal(change('seabury-community-grants-benzie-county'), undefined);
});

test('December 26 corrections withdraw contradicted cutoffs and leave unreadable records unchanged', () => {
  const log = read('research/maintenance-review-log.json');
  const run = log.runs.find(r => r.id === 'held-batch-corrections-2026-12-26');
  const batch = log.runs.find(r => r.id === 'thursday-freshness-2026-12-24');
  const entries = log.entries.filter(e => e.runId === run.id);
  const history = loadRevisions(new URL('../', import.meta.url));
  const funds = read('dist/data/funders.json').funds;
  const current = id => funds.flatMap(f => f.enrichment?.programs ?? []).find(p => p.id === id);
  assert.equal(entries.length, batch.appliedRevisions.length + batch.heldRevisions.length);
  assert.ok(entries.every(e => e.verifiedOn === null));
  for (const e of entries.filter(e => e.retrieval === 'failed')) {
    assert.deepEqual([e.fieldVerifiedOn, e.fields], [null, []]);
    assert.ok(history.every(r => r.programId !== e.programId || r.reviewedOn < batch.localDate));
  }
  assert.deepEqual(entries.filter(e => e.retrieval === 'failed').map(e => e.programId), ['cfh-project-grants', 'fondo-emprender-168']);
  const conflicts = history.filter(r => run.appliedRevisions.includes(r.id) && r.id.endsWith('-deadline-conflict'));
  assert.equal(conflicts.length, 2);
  for (const r of conflicts) {
    const {beforeProgram: {application: before}, afterProgram: {application: after}} = r;
    assert.ok(before.deadlineInstant);
    assert.equal(after.deadlineInstant, null);
    assert.deepEqual([after.route, after.opensOn, after.closesOn], [before.route, before.opensOn, before.closesOn]);
    assert.ok(r.sources.length > 1 && r.sources.every(s => s.checkedOn === run.localDate));
  }
  // Keeping one of the disputed dates still stated it as fact, so a second revision withdraws it.
  const unconfirmed = history.filter(r => run.appliedRevisions.includes(r.id) && r.id.endsWith('-closing-date-unconfirmed'));
  assert.deepEqual(unconfirmed.map(r => r.programId), conflicts.map(r => r.programId));
  for (const r of unconfirmed) {
    const {beforeProgram: {application: before}, afterProgram: {application: after}} = r;
    assert.deepEqual([after.route, after.closesOn, after.deadlineInstant], ['unconfirmed', null, null]);
    assert.deepEqual([after.url, after.opensOn], [before.url, before.opensOn]);
    assert.ok(after.deadlineCandidates.some(c => c.date === before.closesOn));
    assert.deepEqual(current(r.programId).application, after);
  }
  // Both sides of each conflict stay visible to an applicant.
  assert.match(current('caar-grants-2026-27').application.note, /January 17.*January 6/);
  assert.match(current('kcjf-26-001').application.note, /December 31.*December 18/);
});

test('December 24 and 26 cutoffs match the wall-clock time and zone each funder publishes', () => {
  const funds = read('dist/data/funders.json').funds;
  const current = id => funds.flatMap(f => f.enrichment?.programs ?? []).find(p => p.id === id).application;
  // Read on December 26. The quoted text is the funder's own.
  const published = [
    ['visegrad-grants-february-2027', '2027-02-01', '12:00:00', 'Europe/Bratislava'], // "by 12:00 p.m. (noon) CET"
    ['visegrad-plus-grants-february-2027', '2027-02-01', '12:00:00', 'Europe/Bratislava'],
    ['visegrad-strategic-grants-2027', '2027-02-01', '12:00:00', 'Europe/Bratislava'],
    ['refbc-general-grants-2027', '2027-02-02', '17:00:00', 'America/Vancouver'], // "at 5 p.m. Pacific Time", UTC-7 all year in British Columbia
    ['kidsgardening-gromoregood-2027', '2027-02-05', '23:59:00', 'America/Los_Angeles'], // "at 11:59 pm PT"
    ['pollination-seed', '2027-06-30', '23:59:00', 'America/Los_Angeles'], // "Deadline Jun 30 2027 11:59 PM (PDT)"
    ['usda-solid-waste-management-fy2027', '2026-12-31', '23:59:00', 'America/New_York'], // "no later than 11:59 p.m., ET"
    ['neoenergia-eficiencia-energetica-2026', '2027-01-14', '23:59:59', 'America/Sao_Paulo'], // "fuso horário padrão de Brasília"
  ];
  for (const [id, date, time, timeZone] of published) {
    const {closesOn, deadlineInstant} = current(id);
    assert.equal(closesOn, date, id);
    assert.equal(new Date(deadlineInstant).toLocaleString('sv-SE', {timeZone}), `${date} ${time}`, id);
  }
  // "Antragseingang bis" 12.01.27, 08.04.27, 08.07.27 and 07.10.27, with meetings on 02.03.27, 01.06.27, 31.08.27 and 30.11.27.
  const bingo = current('schleswig-holstein-bingo-projektfoerderung');
  assert.equal(bingo.closesOn, '2027-01-12');
  assert.match(bingo.note, /January 12 for the March 2 .*April 8 for June 1, July 8 for August 31 and October 7 for November 30, 2027/);
});

test('December 17 recovery keeps all attempts and the subsequent deadline corrections separate', () => {
  const log=read('research/maintenance-review-log.json');
  const run=log.runs.find(r=>r.id==='thursday-freshness-2026-12-17');
  const followup=log.runs.find(r=>r.id==='deadline-reconciliation-2026-12-20');
  const entries=log.entries.filter(e=>e.runId===run.id);
  assert.deepEqual(entries.map(e=>e.recordKey),[...run.plan.orderedRecordKeys,...run.plan.dailyHandoffKeys]);
  assert.equal(run.plan.orderedRecordKeys.length,133);
  assert.equal(new Set(entries.map(e=>e.recordKey)).size,143);
  for(const entry of entries) {
    assert.equal(entry.verifiedOn,null);
    assert.equal(entry.fieldVerifiedOn,entry.fields.length ? run.localDate : null);
    if(entry.result!=='partial') assert.deepEqual(entry.fields,[]);
  }
  const journal=new Map(loadRevisions(new URL('../', import.meta.url)).map(r=>[r.id,r]));
  const changes=run.appliedRevisions.map(id=>journal.get(id));
  assert.equal(new Set(changes.map(r=>r.programId)).size,22);
  for(const r of changes) {
    assert.equal(r.reviewedOn,run.localDate);
    assert.ok(entries.some(e=>e.fundId===r.fundId && e.programId===r.programId && e.result==='partial'));
  }
  const walmart=changes.find(r=>r.fundId==='local-walmart');
  assert.equal(walmart.beforeProgram.application.closesOn,'2026-12-31');
  assert.equal(walmart.afterProgram.application.closesOn,'2026-11-30');
  assert.equal(walmart.afterProgram.application.route,'closed');
  const corrections=followup.appliedRevisions.map(id=>journal.get(id));
  assert.equal(corrections.length,6);
  for(const r of corrections) {
    assert.equal(r.reviewedOn,followup.localDate);
    const earlier=changes.find(c=>c.programId===r.programId);
    if(earlier) assert.deepEqual(r.beforeProgram,earlier.afterProgram);
    assert.equal(r.afterProgram.application.deadlineInstant,r.beforeProgram.application.deadlineInstant);
    // ACT closed at 22:59 UTC, before the December 20 evening check in California.
    if(r.beforeProgram.application.closesOn===followup.localDate) {
      assert.equal(r.beforeProgram.application.deadlineInstant,'2026-12-20T22:59:00Z');
    }
    if(r.beforeProgram.application.closesOn<=followup.localDate) {
      assert.equal(r.afterProgram.application.route,'closed');
      assert.notEqual(r.afterProgram.award.basis,'current_offer');
      assert.deepEqual(r.screening,{conditions:[],rules:[]});
    } else {
      assert.equal(r.afterProgram.application.route,'open');
      assert.equal(r.afterProgram.application.closesOn,'2027-01-08');
    }
  }
});

test('December 22 corrections follow published dates and keep earlier rounds and source sweeps', () => {
  const log=read('research/maintenance-review-log.json');
  const run=log.runs.find(r=>r.id==='research-corrections-2026-12-22');
  const entries=log.entries.filter(e=>e.runId===run.id);
  const journal=new Map(loadRevisions(new URL('../', import.meta.url)).map(r=>[r.id,r]));
  const changes=run.appliedRevisions.map(id=>journal.get(id));
  assert.equal(changes.length,21);
  assert.equal(entries.length,34);
  assert.ok(entries.every(e=>e.verifiedOn===null));
  const after=new Map();
  for(const r of changes) {
    assert.equal(r.reviewedOn,run.localDate);
    assert.ok(entries.some(e=>e.fundId===r.fundId && e.programId===r.programId && e.result==='partial'), r.id);
    // The earlier terms and evidence stay, in the archive and in the record.
    assert.deepEqual(r.afterProgram.evidence.slice(0,r.beforeProgram.evidence.length),r.beforeProgram.evidence);
    assert.equal(r.afterProgram.name,r.beforeProgram.name);
    assert.equal(r.afterProgram.award.max,r.beforeProgram.award.max);
    if(r.afterProgram.application.route==='closed') assert.notEqual(r.afterProgram.award.basis,'current_offer');
    after.set(r.programId,r.afterProgram.application);
  }
  assert.equal(after.get('keeling-curve-prize').deadlineInstant,'2027-01-16T11:59:00Z');
  assert.equal(after.get('research-grant-program-institutional-track').deadlineInstant,'2027-02-25T21:00:00Z');
  // The request prints two years for this deadline, so it has a date but no exact time.
  for(const track of [1,2,3,4]) {
    const application=after.get('fy27-youth-environmental-education-track'+track);
    assert.deepEqual([application.closesOn,application.deadlineInstant],['2027-01-07',null]);
  }
  // Records named for one round never take over the next one.
  for(const id of ['seed-grant-2026','honnold-core-2026','wildseeds-2026-one-year-grants','2026-echoing-green-fellowship']) assert.equal(after.get(id).route,'closed');
  // Testing access is not a sweep, so it cannot postpone one that already has a schedule.
  for(const source of registry.sources.filter(s=>s.lastUsed?.runId===run.id)) assert.match(source.lastUsed.result,/^Access check only/, source.id);
  for(const id of ['karma-gap','terra-viva','eu-funding-tenders','opportunities-for-africans']) assert.notEqual(registry.sources.find(s=>s.id===id).lastUsed.runId,run.id);
});

test('December 25 revisions change three application notes and nothing else', () => {
  const approved=[
    ["2026-12-25-uc-sarep-application-steps", "local-uc-sarep", "uc-sarep-small-grants-2027-2028",
      "Proposals are due January 13, 2027 at 5:00 PM PST through a Google form. Projects run May 1, 2027 to April 30, 2028.",
      "Proposals are due January 13, 2027 at 5:00 PM PST through a Google form. Projects run May 1, 2027 to April 30, 2028. Google sign-in is required. Submit the cover page form first, then the main application (Part 2), using the same email address on both. Upload the supporting documents as one PDF and the budget form as a separate Excel file. Submitted applications cannot be changed."],
    ["2026-12-25-nlnet-codesupply-ai-disclosure", "local-nlnet", "nlnet-codesupply-call2-2027",
      "Second call closes at noon CET. Select CodeSupply in the form and validate an email address before submission. Later calls depend on remaining budget.",
      "Second call closes at noon CET. Select CodeSupply in the form and validate an email address before submission. Later calls depend on remaining budget. If you need AI assistance for accessibility, keep your prompts and interactions and submit the logs with the form. Disclose any significant AI-generated code already in the codebase you build on, or expected during the project from outside the grant."],
    ["2026-12-25-mbz-species-january-2027-requirements", "local-mbz-species", "mbz-species-january-2027",
      "The next window runs January 4 to 31, 2027, on GMT. Later windows: May 1 to 31 and September 15 to October 15, 2027. Apply online only, in English.",
      "The next window runs January 4 to 31, 2027. The deadline is based on GMT, but the pages checked give no closing hour. Later windows: May 1 to 31 and September 15 to October 15, 2027. Apply online only, in English. Cite a website or publication for the species' conservation status. For continuation funding, the earlier project must be complete and the Fund must have all required reports by the submission deadline."],
  ];
  const journal=loadRevisions(new URL('../', import.meta.url));
  const log=read('research/maintenance-review-log.json');
  const run=log.runs.find(r=>r.id==='application-notes-2026-12-25');
  const entries=log.entries.filter(e=>e.runId===run.id);
  assert.deepEqual(run.appliedRevisions,approved.map(([id])=>id));
  assert.equal(entries.length,3);
  const withoutNote=program=>({...program,evidence:null,application:{...program.application,note:null}});
  for(const [id,fundId,programId,before,after] of approved) {
    const r=journal.find(item=>item.id===id);
    assert.deepEqual([r.fundId,r.programId,r.changedPaths],[fundId,programId,['application.note']]);
    assert.equal(r.beforeProgram.application.note,before);
    assert.equal(r.afterProgram.application.note,after);
    // Dates, links, routes, eligibility and amounts stay, and so does every earlier evidence row and source.
    assert.deepEqual(withoutNote(r.afterProgram),withoutNote(r.beforeProgram));
    const earlier=r.beforeProgram.evidence.length;
    assert.deepEqual(r.afterProgram.evidence.slice(0,earlier),r.beforeProgram.evidence);
    assert.ok(r.afterProgram.evidence.slice(earlier).every(e=>e.checkedOn===run.localDate && e.fields.join()==='application.note'));
    const prior=r.priorFundRecord, result=r.resultFundRecord;
    assert.deepEqual(result.enrichment.sources.slice(0,prior.enrichment.sources.length),prior.enrichment.sources);
    assert.equal(result.verifiedOn,prior.verifiedOn);
    assert.equal(result.enrichment.researchedOn,prior.enrichment.researchedOn);
    // Reading a note is not a whole review and cannot defer a deadline reminder.
    const entry=entries.find(e=>e.fundId===fundId && e.programId===programId);
    assert.deepEqual([entry.verifiedOn,entry.fields],[null,['application.note']]);
  }
});

test('every registry source says what it covers, how to reach it and how far to trust it', () => {
  const themes = new Set(coverage.themes.map(theme => theme.id));
  const ids = new Set();
  for (const source of registry.sources) {
    assert.match(source.id, /^[a-z0-9-]+$/);
    assert.ok(!ids.has(source.id), 'duplicate '+source.id); ids.add(source.id);
    assert.equal(new URL(source.url).protocol, 'https:', source.id);
    assert.ok(['government-portal','funder-directory','foundation-database','ecosystem-list','aggregator'].includes(source.kind), source.id);
    assert.ok(['official-call-directory','discovery-only'].includes(source.role), source.id);
    assert.ok(['free','registration','paid'].includes(source.access.cost), source.id);
    assert.ok(['official','curated','community'].includes(source.reliability.level), source.id);
    assert.ok(['active','candidate','blocked','retired'].includes(source.status), source.id);
    for (const note of [source.name, source.access.terms, source.query, source.reliability.note]) assert.ok(note.trim(), source.id);
    assert.ok(Number.isInteger(source.cadenceDays) && source.cadenceDays >= 0, source.id);
    assert.ok(source.covers.themes.length && source.covers.places.length && source.covers.languages.length, source.id);
    for (const theme of source.covers.themes) assert.ok(themes.has(theme), source.id+' theme '+theme);
    for (const form of source.covers.formsOfCapital) assert.ok(coverage.formsOfCapital.includes(form), source.id+' form '+form);
    // Only a source's own listing can be evidence; a database or aggregator never is.
    if (source.role === 'official-call-directory') assert.ok(['government-portal','funder-directory'].includes(source.kind), source.id);
    if (source.reliability.level === 'official') assert.equal(source.role, 'official-call-directory', source.id);
    // A source nobody has used makes no claim about a past result, and a used one names it.
    if (source.lastUsed === null) assert.equal(source.status, 'candidate', source.id);
    else {
      assert.match(source.lastUsed.on, DATE, source.id);
      assert.ok(source.lastUsed.runId && source.lastUsed.result, source.id);
    }
  }
});

test('the coverage ledger only records cells and forms it defines', () => {
  assert.equal(coverage.formsOfCapital.length, 8);
  const seen = new Set();
  for (const cell of coverage.cells) {
    assert.ok(cellIds.has(cell.id), cell.id);
    assert.ok(!seen.has(cell.id), 'duplicate '+cell.id); seen.add(cell.id);
    assert.match(cell.lastSearchedOn, DATE);
    assert.ok(cell.runId && cell.result, cell.id);
    assert.equal(cell.forms.financial, cell.lastSearchedOn, cell.id+' searches money every time');
    for (const [form, on] of Object.entries(cell.forms)) {
      assert.ok(coverage.formsOfCapital.includes(form), cell.id+' '+form);
      assert.ok(DATE.test(on) && on <= cell.lastSearchedOn, cell.id+' '+form);
    }
  }
});

const fixture = {
  registry: {sources: [
    {id: 'weekly', name: 'Weekly', status: 'active', cadenceDays: 7, access: {cost: 'free'}, lastUsed: {on: '2026-11-01'}},
    {id: 'fresh', name: 'Fresh', status: 'active', cadenceDays: 28, access: {cost: 'free'}, lastUsed: {on: '2026-11-01'}},
    {id: 'new', name: 'New', status: 'candidate', cadenceDays: 28, access: {cost: 'free'}, lastUsed: null},
    {id: 'paid', name: 'Paid', status: 'candidate', cadenceDays: 28, access: {cost: 'paid'}, lastUsed: null},
    {id: 'unscheduled', name: 'Unscheduled', status: 'active', cadenceDays: 0, access: {cost: 'free'}, lastUsed: null},
  ]},
  coverage: {cadenceDays: 28, cellsPerRun: 3, formsOfCapital: ['financial','material','living'],
    themes: [{id: 'a'}, {id: 'b'}], places: [{id: 'x', languages: ['en']}, {id: 'y', languages: ['pt']}],
    cells: [
      {id: 'a/x', lastSearchedOn: '2026-11-10', forms: {financial: '2026-11-10', material: '2026-11-10'}},
      {id: 'b/y', lastSearchedOn: '2026-10-01', forms: {financial: '2026-10-01', material: '2026-09-01', living: '2026-10-01'}},
    ]},
};

test('discovery plans due sources and the longest-unsearched cells, and skips what was just covered', () => {
  const plan = discoveryPlan({...fixture, asOf: '2026-11-15'});
  assert.deepEqual(plan.sources.map(source => source.id), ['new', 'weekly']);
  assert.deepEqual(plan.cells.map(cell => cell.id), ['a/y', 'b/x', 'b/y']);
  assert.equal(plan.cellsDue, 3);
  assert.deepEqual(plan.cells.find(cell => cell.id === 'b/y').formsOfCapital, ['financial', 'material']);
  assert.deepEqual(plan.cells.find(cell => cell.id === 'a/y').languages, ['pt']);
  assert.deepEqual(discoveryPlan({...fixture, asOf: '2026-11-15'}), plan, 'same records, same plan');
});

const program = (id, application, checkedOn) => ({id, name: id, application, evidence: [{checkedOn}]});
const catalog = {funds: [
  {id: 'f1', name: 'One', enrichment: {programs: [
    program('closing', {route: 'open', closesOn: '2026-12-01'}, '2026-11-01'),
    program('checked', {route: 'open', closesOn: '2026-12-01'}, '2026-11-18'),
    program('passed', {route: 'open', closesOn: '2026-11-10'}, '2026-11-18'),
    program('old-closed', {route: 'closed', closesOn: '2026-01-01'}, '2026-08-01'),
    program('recent-closed', {route: 'closed', closesOn: '2026-01-01'}, '2026-10-01'),
    program('flaky', {route: 'rolling'}, '2026-11-18'),
  ]}},
  {id: 'f2', name: 'Two', verifiedOn: '2026-07-01', enrichment: {programs: []}},
]};
const failed = attemptedOn => ({fundId: 'f1', programId: 'flaky', attemptedOn, verifiedOn: null, result: 'failed'});

test('manual first-use limit never displaces a feed or a previously searched source', () => {
  const registry = {firstUsePerRun:1, sources:[...fixture.registry.sources,
    {...fixture.registry.sources[2],id:'untried'}, {...fixture.registry.sources[2],id:'feed',feed:'https://example.org/'}]};
  const plan=discoveryPlan({...fixture,registry,asOf:'2026-11-15'});
  assert.equal(plan.sourcesDue,4);
  assert.deepEqual(plan.sources.map(s=>s.id),['feed','new','weekly']);
});

test('daily monitor keeps recent checks, past active cutoffs and announced openings in view', () => {
  const copy=structuredClone(catalog);
  const rounds=copy.funds[0].enrichment.programs;
  for(const date of ['2026-12-11','2026-12-12']) rounds.push(program(date,{route:'future',opensOn:date},'2026-11-20'));
  assert.deepEqual(deadlinePlan({catalog:copy,intervals,asOf:'2026-11-20'}).deadlines.map(r=>r.id),
    ['f1::passed','f1::checked','f1::closing','f1::2026-12-11']);
});
const log = {entries: [failed('2026-11-05'), failed('2026-11-12'), failed('2026-11-19'),
  {fundId: 'f1', programId: 'recent-closed', attemptedOn: '2026-10-01', verifiedOn: '2026-10-01', result: 'verified', nextReviewOn: '2026-11-15'}]};

test('freshness puts near deadlines, passed cutoffs and failing sources first, then the oldest due', () => {
  const plan = freshnessPlan({catalog, log, intervals, asOf: '2026-11-20'});
  const reasons = Object.fromEntries(plan.priority.map(record => [record.programId, record.reasons]));
  assert.deepEqual(reasons, {passed: ['cutoff-passed-still-open'], closing: ['closing-soon'], flaky: ['repeated-failed-retrieval']});
  // An earlier review a run asked for counts; a record inside its interval does not.
  assert.deepEqual(plan.oldestDue.map(record => record.id), ['f2::@source', 'f1::old-closed', 'f1::recent-closed']);
  assert.equal(plan.records, 7);
});

test('a failed retrieval never counts as a verification', () => {
  const plan = freshnessPlan({catalog, log, intervals, asOf: '2026-11-20'});
  const flaky = [...plan.priority, ...plan.oldestDue].find(record => record.programId === 'flaky');
  assert.equal(flaky.lastVerifiedOn, '2026-11-18');
});

test('only a current cutoff check can defer a deadline reminder', () => {
  const round = program('near', {route:'open', closesOn:'2026-12-18'}, '2026-12-02');
  round.evidence[0].fields = ['programs.0.application'];
  round.evidence.push({checkedOn:'2026-12-15',fields:['award']});
  const catalog = {funds:[{id:'owner',enrichment:{programs:[round]}}]};
  const check = (fields, result='partial') => freshnessPlan({catalog, intervals, asOf:'2026-12-16',
    log:{entries:[{fundId:'owner',programId:'near',attemptedOn:'2026-12-15',
      fieldVerifiedOn:'2026-12-15',fields,result}]}}).priority.length;
  assert.equal(check(['award']), 1);
  assert.equal(check(['application.note','application.route','application.url']), 1);
  assert.equal(check(['application.closesOn'], 'failed'), 1);
  assert.equal(check(['application.closesOn']), 0);
  assert.equal(check(['application']), 0);
  const due = freshnessPlan({catalog,intervals,asOf:'2026-12-16',log:{entries:[]}}).priority[0];
  assert.equal(due.lastVerifiedOn,'2026-12-02');
  assert.equal(due.lastCutoffCheckOn,'2026-12-02');
  assert.equal(due.lastFieldCheckOn,'2026-12-15');
  assert.equal(due.dueOn,'2027-01-01');
});

test('weekly reviews reserve space outside the last pass and rotate follow-ups', () => {
  const catalog = {funds:Array.from({length:8}, (_,i)=>({id:'fund'+i, verifiedOn:'2026-01-01'}))};
  const entries = [0,1,2,3].map(i=>({fundId:'fund'+i,runId:'last',attemptedOn:'2026-12-03',result:'partial'}));
  const plan = () => freshnessPlan({catalog, intervals:{...intervals, oldestDuePerRun:5, followupsPerRun:2},
    asOf:'2026-12-16',log:{entries,runs:[{id:'last',runType:'thursday-freshness',localDate:'2026-12-03'}]}});
  assert.deepEqual(plan().oldestDue.map(r=>r.fundId), ['fund0','fund1','fund4','fund5','fund6']);
  entries.push({fundId:'fund0',attemptedOn:'2026-12-15',result:'failed'});
  assert.deepEqual(plan().oldestDue.map(r=>r.fundId), ['fund1','fund2','fund4','fund5','fund6']);
  entries.length=1;
  assert.equal(new Set(plan().oldestDue.map(r=>r.id)).size,5);
});

test('the verification standard states the intervals the planner applies', () => {
  const standard = text('.claude/skills/catalog-research/verification-standard.md');
  const row = label => standard.split('\n').find(line => line.startsWith('| '+label)) ?? assert.fail('no row: '+label);
  assert.match(row('A program closing within'), new RegExp(`within ${intervals.closingWindowDays} days \\| ${intervals.closingRecheckDays} days`));
  const days = route => intervals.routeDays[route];
  for (const [label, routes] of [['Route and dates', ['open','rolling','inquiry','future','unconfirmed','unverified']], ['Route of a', ['closed','relationship','restricted','directory']]]) {
    for (const route of routes) assert.ok(row(label).includes('`'+route+'`') && row(label).includes(`| ${days(route)} days`), route);
  }
  assert.equal(days('source-only'), days('closed'));
  assert.ok(row('Eligibility, award, geography and costs of an active').includes(`| ${intervals.termsDays.active} days`));
  assert.ok(row('Eligibility, award, geography and costs of an inactive').includes(`| ${intervals.termsDays.inactive} days`));
  assert.ok(row('Funder identity').includes(`| ${intervals.identityDays} days`));
  assert.deepEqual(Object.keys(intervals.routeDays).filter(route => route !== 'source-only').sort(), [...read('dist/data/enrichment.schema.json').properties.programs.items.properties.application.properties.route.enum].sort());
});

test('current names follow the naming rule, and every rename keeps its earlier name', () => {
  const catalog = read('dist/data/funders.json');
  const programs = new Map(catalog.funds.flatMap(fund => (fund.enrichment?.programs ?? []).map(program => [fund.id+'::'+program.id, program.name])));
  for (const fund of catalog.funds) for (const name of [fund.name, fund.displayName, fund.program].filter(Boolean)) assert.deepEqual(nameProblems(name), [], fund.id+' '+name);
  for (const [key, name] of programs) assert.deepEqual(nameProblems(name), [], key+' '+name);
  const passes = fs.readdirSync(new URL('../research/maintenance-history/', import.meta.url)).filter(name => name.startsWith('name-normalization-'));
  assert.ok(passes.length >= 2);
  for (const pass of passes) for (const row of read('research/maintenance-history/'+pass+'/renames.json').programs) {
    assert.ok(nameProblems(row.before).length && row.before !== row.after, row.programId);
    assert.ok(programs.has(row.fundId+'::'+row.programId), 'program id kept: '+row.programId);
  }
  // A funder's programs stay distinguishable by name.
  for (const fund of catalog.funds) {
    const names = (fund.enrichment?.programs ?? []).map(program => program.name);
    assert.equal(new Set(names).size, names.length, fund.id);
  }
});

test('the naming rule flags dashes and years run into words, and leaves fiscal years alone', () => {
  assert.deepEqual(nameProblems('Sustaining Grants 2026\u201327'), []);
  assert.deepEqual(nameProblems('Preselected charitable grants: FY2024 filed policy'), []);
  assert.deepEqual(nameProblems('LA2050 Grants Challenge: 2026'), []);
  assert.deepEqual(nameProblems('BESTLIFE2030: third call'), []);
  assert.deepEqual(nameProblems('Sustaining Grants2026\u201327'), ['has no space before a year']);
  assert.deepEqual(nameProblems('Restack \u2014 first call 2026'), ['has an em dash']);
});
