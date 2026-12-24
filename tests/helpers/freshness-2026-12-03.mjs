import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {loadRevisions,undoEdit} from '../../scripts/revision-history.mjs';

const root=new URL('../../',import.meta.url);
const december7Discovery=JSON.parse(fs.readFileSync(
  new URL('research/maintenance-history/discovery-2026-12-07/preservation.json',root)
));
const december21Discovery=JSON.parse(fs.readFileSync(
  new URL('research/maintenance-history/discovery-2026-12-21/preservation.json',root)
));
const december21Batch=JSON.parse(fs.readFileSync(
  new URL('research/maintenance-history/targeted-discovery-2026-12-21/preservation.json',root)
));
const december23Batch=JSON.parse(fs.readFileSync(
  new URL('research/maintenance-history/targeted-discovery-2026-12-23/preservation.json',root)
));
export const freshnessRevisions=loadRevisions(root).filter(r=>r.id.startsWith('2026-12-03-freshness-'));
// Two additions carry the date December 21: the batch, then the Monday discovery on top of it. The second batch
// followed on December 23. The journal's length at each tells which revisions came after it. Dates cannot: a later
// one can carry an earlier review date.
const afterSecondBatch=loadRevisions(root).slice(december23Batch.journalLength).reverse();
const afterDiscovery=loadRevisions(root).slice(december21Discovery.journalLength,december23Batch.journalLength).reverse();
const afterBatch=loadRevisions(root).slice(december21Batch.journalLength,december21Discovery.journalLength).reverse();
const laterRevisions=loadRevisions(root).slice(0,december21Batch.journalLength).filter(r=>r.reviewedOn>'2026-12-07').reverse();
export const latestDiscoveryArchive=JSON.parse(fs.readFileSync(new URL('research/maintenance-history/discovery-2026-11-30/preservation.json',root)));
const {fundId,addition}=latestDiscoveryArchive;
export const targetedDiscoveryArchive=JSON.parse(fs.readFileSync(
  new URL('research/maintenance-history/discovery-2026-12-03/preservation.json',root)
));

// An older archive holds the whole value it left, so the input must match it. A newer one is checked by hash.
function undo(document,edit,message) {
  if('after' in edit) assert.deepEqual(edit.keys.reduce((value,key)=>value[key],document),edit.after,message);
  undoEdit(document,edit);
}

// The two large batches are too big to archive twice, so their archives hold counts and hashes.
function removeBatch(rows,count,sha256) {
  const removed=rows.splice(-count);
  assert.equal(removed.length,count);
  assert.equal(createHash('sha256').update(JSON.stringify(removed)).digest('hex'),sha256,'batch must match its archive');
}

function undoCatalogRevisions(restored,revisions) {
  for(const revision of revisions) {
    const index=restored.funds.findIndex(f=>f.id===revision.fundId);
    assert.deepEqual(restored.funds[index],revision.resultFundRecord,'freshness may only change the archived fund record');
    restored.funds[index]=structuredClone(revision.priorFundRecord);
  }
}

function undoCatalogAdditions(restored,archive) {
  assert.deepEqual(restored.funds.splice(-archive.newFundIds.length).map(f=>f.id),archive.newFundIds);
  Object.assign(restored,archive.priorTopLevel);
}

function undoInputRevisions(restored,path,revisions) {
  for(const revision of revisions) for(const edit of [...revision.edits].reverse()) {
    if(edit.path===path) undo(restored,edit);
  }
}

function undoInputBatch(restored,path,archive) {
  if(path==='research/supplemental-funders.json') {
    removeBatch(restored.funds,archive.newFundIds.length,archive.fundAdditionsSha256);
  } else if(path.endsWith('/program-conditions.json')) {
    removeBatch(restored.conditions,archive.conditionAdditions,archive.conditionAdditionsSha256);
  }
}

function undoInputAdditions(restored,path,archive) {
  if(path==='research/supplemental-funders.json') {
    assert.deepEqual(restored.funds.splice(-archive.fundAdditions.length),archive.fundAdditions);
  } else if(path==='research/history-intake.json') {
    assert.deepEqual(restored.reviewed.splice(-archive.intakeAdditions.length),archive.intakeAdditions);
  } else if(path.endsWith('/program-conditions.json')) {
    assert.deepEqual(restored.conditions.splice(-archive.conditionAdditions.length),archive.conditionAdditions);
  }
}

// Undo new revisions before undoing the discoveries they may have changed.
export function december7Catalog(data) {
  const restored=structuredClone(data);
  undoCatalogRevisions(restored,afterSecondBatch);
  undoCatalogAdditions(restored,december23Batch);
  undoCatalogRevisions(restored,afterDiscovery);
  undoCatalogAdditions(restored,december21Discovery);
  undoCatalogRevisions(restored,afterBatch);
  undoCatalogAdditions(restored,december21Batch);
  undoCatalogRevisions(restored,laterRevisions);
  return restored;
}

function catalogBeforeTargetedDiscovery(data) {
  const restored=december7Catalog(data);
  assert.deepEqual(restored.funds.splice(-december7Discovery.newFundIds.length).map(f=>f.id),december7Discovery.newFundIds);
  Object.assign(restored,december7Discovery.priorTopLevel);
  const {fundId,addition,newFundIds,priorTopLevel}=targetedDiscoveryArchive;
  assert.deepEqual(restored.funds.splice(-newFundIds.length).map(f=>f.id),newFundIds);
  const fund=restored.funds.find(f=>f.id===fundId);
  assert.deepEqual(fund.enrichment.programs.pop(),addition.program);
  assert.deepEqual(fund.enrichment.sources.splice(-addition.sources.length),addition.sources);
  Object.assign(fund,priorTopLevel);
  return restored;
}

function inputBeforeTargetedDiscovery(path,value) {
  const restored=structuredClone(value);
  // Some revisions hash the whole list, so each addition goes before the revisions that preceded it.
  undoInputRevisions(restored,path,afterSecondBatch);
  undoInputBatch(restored,path,december23Batch);
  undoInputRevisions(restored,path,afterDiscovery);
  undoInputAdditions(restored,path,december21Discovery);
  undoInputRevisions(restored,path,afterBatch);
  undoInputBatch(restored,path,december21Batch);
  undoInputRevisions(restored,path,laterRevisions);
  undoInputAdditions(restored,path,december7Discovery);
  const {addition,newFundIds,intakeAdditions,conditionAdditions}=targetedDiscoveryArchive;
  if(path==='research/supplemental-funders.json') {
    assert.deepEqual(restored.funds.splice(-newFundIds.length).map(row=>row.fund.id),newFundIds);
    assert.deepEqual(restored.programAdditions.pop(),addition);
  } else if(path==='research/history-intake.json') {
    assert.deepEqual(restored.reviewed.splice(-intakeAdditions.length),intakeAdditions);
  } else if(path.endsWith('/program-conditions.json')) {
    assert.deepEqual(restored.conditions.splice(-conditionAdditions.length),conditionAdditions);
  }
  return restored;
}

export function catalogWithoutCodeSupply(data) {
  const restored=catalogBeforeTargetedDiscovery(data);
  const fund=restored.funds.find(f=>f.id===fundId);
  undoCodeSupply(fund);
  return restored;
}

export function undoCodeSupply(fund) {
  assert.deepEqual(fund.enrichment.programs.pop(),addition.program,'CodeSupply addition');
  assert.deepEqual(fund.enrichment.sources.splice(-addition.sources.length),addition.sources,'CodeSupply source additions');
  fund.additionalSources=fund.enrichment.sources.slice(1).map(s=>s.url);
}

// Tests with an October or November clock need the terms and screening that
// existed then. Current-catalog tests must keep reading the current inputs.
export function catalogBeforeFreshness(data) {
  const restored=catalogWithoutCodeSupply(data);
  for(const revision of [...freshnessRevisions].reverse()) {
    const index=restored.funds.findIndex(f=>f.id===revision.fundId);
    assert.deepEqual(restored.funds[index],revision.resultFundRecord,'freshness may only change the archived fund record');
    restored.funds[index]=structuredClone(revision.priorFundRecord);
  }
  return restored;
}

export function inputWithoutCodeSupply(path,value) {
  const restored=inputBeforeTargetedDiscovery(path,value);
  if(path==='research/supplemental-funders.json') {
    const {enrichment}=restored.funds.find(f=>f.fund.id===fundId);
    assert.deepEqual(enrichment.programs.pop(),addition.program,'CodeSupply addition');
    assert.deepEqual(enrichment.sources.splice(-addition.sources.length),addition.sources,'CodeSupply source additions');
  } else if(path==='research/program-conditions.json') {
    assert.deepEqual(restored.conditions.splice(-addition.conditions.length),addition.conditions);
  } else if(path==='research/history-intake.json') {
    assert.deepEqual(restored.reviewed.splice(-addition.intakeAdditions.length),addition.intakeAdditions);
  }
  return restored;
}

export function inputBeforeFreshness(path,value) {
  const restored=inputWithoutCodeSupply(path,value);
  for(const revision of [...freshnessRevisions].reverse()) for(const edit of [...revision.edits].reverse()) {
    if(edit.path===path) undo(restored,edit,'freshness input must match its archived result');
  }
  return restored;
}
