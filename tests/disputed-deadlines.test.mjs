import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {ACCESS, accessGroup, applicationTiming, effectiveAccess, favoritesCsv, filterFunds, sortFunds} from '../dist/domain.mjs';
import {emptySaved, toggleSaved} from '../dist/storage.mjs';
import {upcomingWindows} from '../dist/deadlines.mjs';
import {programFund} from '../dist/matching.mjs';
import {deadlinePlan, freshnessPlan} from '../scripts/research-plan.mjs';
import {validateResearch} from '../scripts/research-validation.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL('../' + name, import.meta.url), 'utf8'));
const catalog = read('dist/data/funders.json');
const coverage = read('dist/data/research-coverage.json');
const schema = read('dist/data/enrichment.schema.json');
const intervals = read('research/review-intervals.json');
const log = read('research/maintenance-review-log.json');
const pick = (fundId, programId) => {
  const fund = catalog.funds.find(f => f.id === fundId);
  const program = fund.enrichment.programs.find(p => p.id === programId);
  return {fund, program, view: programFund(fund, program), key: `${fundId}::${programId}`};
};
// Two official sources give each of these a different closing date, and none settles it.
const disputed = [
  {...pick('local-dfat-australia', 'caar-grants-2026-27'), dates: ['2027-01-06', '2027-01-17'], words: [/January 6/, /January 17/]},
  {...pick('local-kenya-catalytic-jobs-fund', 'kcjf-26-001'), dates: ['2026-12-18', '2026-12-31'], words: [/December 18/, /December 31/]},
];
// Ordinary confirmed deadlines: a date alone, and an exact moment.
const dated = pick('local-fundacao-cultural-lages', 'lages-cultura-viva-tcc-006-2026');
const exact = pick('local-climate-curve', 'keeling-curve-prize');
const DAY = 86400000;
const around = dates => dates.flatMap(date => {
  const start = Date.parse(date + 'T00:00:00Z');
  return [start - 1, start, start + DAY - 1, start + DAY, start + 2 * DAY].map(ms => new Date(ms));
});

test('a disputed closing date never makes a call open or closed, on any side of either date', () => {
  for (const {view, dates, key} of disputed) for (const now of around(dates)) {
    const access = effectiveAccess(view, now);
    assert.equal(accessGroup(access), 'unverified', `${key} at ${now.toISOString()} reads ${access}`);
    assert.doesNotMatch(ACCESS[access].label, /open|closed|ended/i);
  }
});
test('confirmed deadlines still open and close at their own boundary', () => {
  const end = Date.parse('2027-01-09T00:00:00Z');
  assert.equal(dated.view.deadlineDate, '2027-01-08');
  assert.deepEqual([end - 1, end].map(ms => effectiveAccess(dated.view, new Date(ms))), ['open', 'closed']);
  const instant = Date.parse(exact.view.deadlineInstant);
  assert.deepEqual([instant, instant + 1].map(ms => effectiveAccess(exact.view, new Date(ms))), ['open', 'closed']);
  assert.match(applicationTiming(dated.view, new Date(end - 1)), /^Source deadline: 2027-01-08 \(exact time unverified\)\./);
});
test('the live site shows no countdown for a disputed date and keeps confirmed ones', () => {
  for (const {program, dates, key} of disputed) for (const now of around(dates))
    assert.ok(upcomingWindows(catalog.funds, now, 60).every(w => w.program !== program), `${key} at ${now.toISOString()}`);
  const shown = upcomingWindows(catalog.funds, new Date('2027-01-05T12:00:00Z'), 21).map(w => w.program.id);
  assert.ok(shown.includes(dated.program.id) && shown.includes(exact.program.id));
});
test('the public timing text names both dates, says they are unconfirmed and claims neither', () => {
  for (const {view, dates, words, key} of disputed) for (const now of around(dates)) {
    const text = applicationTiming(view, now);
    assert.match(text, /Closing date unconfirmed/, key);
    for (const date of dates) assert.ok(text.includes(date), `${key} hides ${date}`);
    for (const word of words) assert.match(text, word);
    assert.doesNotMatch(text, /Source deadline|Cycle ended/, key);
  }
});
test('sorting and access filters do not use a disputed date', () => {
  const now = new Date('2026-12-26T12:00:00Z');
  const views = [...disputed.map(d => d.view), dated.view, exact.view];
  assert.deepEqual(sortFunds(views, 'deadline', now).slice(0, 2).map(f => f.displayProgramId), [dated.program.id, exact.program.id]);
  const inGroup = access => filterFunds(views, {access}, [], now).map(f => f.displayProgramId);
  assert.deepEqual(inGroup('available'), [dated.program.id, exact.program.id]);
  assert.deepEqual(inGroup('future'), []);
  assert.deepEqual(inGroup('unverified'), disputed.map(d => d.program.id));
});
test('the shortlist export gives a disputed call no deadline column value and says why', () => {
  const row = view => favoritesCsv([view], toggleSaved(emptySaved(), view.id, 'general'), 'all', new Date('2027-01-02T12:00:00Z'));
  for (const {view, dates, program} of disputed) {
    const csv = row({...view, enrichment: {...view.enrichment, programs: [program]}});
    assert.doesNotMatch(csv, /Source deadline/);
    for (const date of dates) {
      assert.ok(csv.includes(date));
      assert.doesNotMatch(csv, new RegExp(`(^|,)${date}(,|\r)`), 'no cell holds a disputed date alone');
    }
    assert.match(csv, /Closing date unconfirmed/);
  }
  assert.match(row(dated.view), /,2027-01-08,/);
});
test('the catalog keeps each candidate with its source and derives nothing definite from it', () => {
  for (const {fund, program, dates, key} of disputed) {
    const {route, url, closesOn, deadlineInstant, deadlineCandidates} = program.application;
    assert.deepEqual([route, closesOn, deadlineInstant], ['unconfirmed', null, null], key);
    assert.ok(url.startsWith('https://'), 'the public route stays, apart from whether it accepts applications now');
    assert.deepEqual([...new Set(deadlineCandidates.map(c => c.date))].sort(), dates);
    for (const c of deadlineCandidates)
      assert.ok(program.evidence.some(e => e.url === c.url && e.checkedOn === c.checkedOn), `${key} ${c.date} has no evidence`);
    assert.ok(program.unknowns.some(u => /December 18|closing date is unresolved/.test(u)));
    if (fund.displayProgramId === program.id)
      assert.deepEqual([fund.access, fund.deadlineDate, fund.deadlineInstant, fund.deadlineCandidates], ['unconfirmed', null, null, deadlineCandidates]);
  }
  const kenya = coverage.records.find(r => r.sourceRecordId === 'local-kenya-catalytic-jobs-fund').fields;
  assert.deepEqual([kenya.datedDeadline, kenya.upcomingDatedDeadline], [false, false]);
});
test('the planner keeps rechecking a disputed date and never plans it as the deadline', () => {
  for (const {key, dates} of disputed) {
    const rows = deadlinePlan({catalog, intervals, asOf: '2026-12-28'}).deadlines.filter(r => r.id === key);
    assert.deepEqual(rows.map(r => [r.on, r.event]), dates.map(date => [date, 'closing-date-disputed']));
    assert.ok(rows.every(r => r.deadlineInstant === null && r.evidence.length === 1));
    for (const asOf of ['2027-01-02', '2027-02-01']) {
      const record = freshnessPlan({catalog, log, intervals, asOf}).priority.find(r => r.id === key);
      assert.ok(record, `${key} is not a priority on ${asOf}`);
      assert.equal(record.closesOn, null);
      assert.deepEqual(record.reasons, ['closing-date-disputed']);
    }
  }
  const control = deadlinePlan({catalog, intervals, asOf: '2026-12-28'}).deadlines.filter(r => r.id === dated.key);
  assert.deepEqual(control.map(r => [r.on, r.event]), [['2027-01-08', 'closes']]);
});
test('validation refuses a disputed date beside a definite date, an open or closed route, or missing evidence', () => {
  const {fund, program} = disputed[0];
  const index = fund.enrichment.programs.indexOf(program);
  const changed = change => {
    const record = structuredClone(fund.enrichment);
    change(record.programs[index].application);
    return () => validateResearch(record, schema);
  };
  assert.doesNotThrow(changed(() => {}));
  assert.throws(changed(a => { a.closesOn = '2027-01-06'; }), /disputed/i);
  assert.throws(changed(a => { a.deadlineInstant = '2027-01-17T12:00:00Z'; }), /disputed/i);
  for (const route of ['open', 'rolling', 'closed']) assert.throws(changed(a => { a.route = route; }), /disputed/i);
  assert.throws(changed(a => { a.deadlineCandidates.forEach(c => { c.date = '2027-01-06'; }); }), /disputed/i);
  assert.throws(changed(a => { a.deadlineCandidates.length = 1; }), /not enough entries/);
  assert.throws(changed(a => { a.deadlineCandidates[0].url = 'https://example.org/'; }), /disputed/i);
  assert.throws(changed(a => { a.deadlineCandidates[0].date = '2027-02-30'; }), /invalid date/);
});
