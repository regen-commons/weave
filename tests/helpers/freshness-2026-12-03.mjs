import assert from 'node:assert/strict';
import {loadRevisions} from '../../scripts/revision-history.mjs';

const root=new URL('../../',import.meta.url);
export const freshnessRevisions=loadRevisions(root).filter(r=>r.id.startsWith('2026-12-03-freshness-'));

// Tests with an October or November clock need the terms and screening that
// existed then. Current-catalog tests must keep reading the current inputs.
export function catalogBeforeFreshness(data) {
  const restored=structuredClone(data);
  for(const revision of [...freshnessRevisions].reverse()) {
    const index=restored.funds.findIndex(f=>f.id===revision.fundId);
    assert.deepEqual(restored.funds[index],revision.resultFundRecord,'freshness may only change the archived fund record');
    restored.funds[index]=structuredClone(revision.priorFundRecord);
  }
  return restored;
}

export function inputBeforeFreshness(path,value) {
  const restored=structuredClone(value);
  for(const revision of [...freshnessRevisions].reverse()) for(const edit of [...revision.edits].reverse()) {
    if(edit.path!==path) continue;
    let parent=restored;
    for(const key of edit.keys.slice(0,-1)) parent=parent[key];
    assert.deepEqual(parent[edit.keys.at(-1)],edit.after,'freshness input must match its archived result');
    parent[edit.keys.at(-1)]=structuredClone(edit.before);
  }
  return restored;
}
