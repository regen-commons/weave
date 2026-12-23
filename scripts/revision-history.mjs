import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// The JavaScript reader of the archives scripts/revision_import.py writes. A version 2 archive keeps the funder's
// prior record in full and everything else as changes, so its other records are rebuilt here and checked by hash.
const mismatch=()=>Error('A recorded change does not match the value it applies to');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sorted=value=>Array.isArray(value)?value.map(sorted):value&&typeof value==='object'
  ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,sorted(value[key])])):value;
const digest=value=>createHash('sha256').update(JSON.stringify(sorted(value))).digest('hex');
const at=(document,keys)=>keys.reduce((value,key)=>value?.[key],document);

function patched(value,changes,undo=false) {
  const document=[structuredClone(value)];
  for(const change of undo?[...changes].reverse():changes) {
    const keys=[0,...change.keys], held=at(document,keys);
    if('at' in change) {
      const [expected,wanted]=undo?[change.added,change.removed]:[change.removed,change.added];
      if(!Array.isArray(held) || !same(held.slice(change.at,change.at+expected.length),expected)) throw mismatch();
      held.splice(change.at,expected.length,...structuredClone(wanted));
    } else {
      const [expected,wanted]=undo?[change.after,change.before]:[change.before,change.after];
      if(!same(held,expected)) throw mismatch();
      at(document,keys.slice(0,-1))[keys.at(-1)]=structuredClone(wanted);
    }
  }
  return document[0];
}

function expanded(stored) {
  if(stored.version===1) return stored;
  if(stored.version!==2) throw Error('Invalid revision archive');
  const {resultChanges,resultFundSha256,...kept}=stored;
  const prior=stored.priorFundRecord, result=patched(prior,resultChanges);
  if(digest(prior)!==stored.expectedFundSha256 || digest(result)!==resultFundSha256) throw Error('Rebuilt record differs from its recorded hash: '+stored.id);
  const program=fund=>fund.enrichment.programs.find(p=>p.id===stored.programId);
  return {...kept,beforeProgram:program(prior),afterProgram:program(result),
    retainedSources:[...prior.enrichment.sources,...stored.sources],resultFundRecord:result};
}

/** Set one input back to what it held before a revision, from either archive version. */
export function undoEdit(document,edit) {
  let value=edit.before;
  if(edit.changes) {
    const current=at(document,edit.keys);
    if(digest(current)!==edit.afterSha256) throw Error('Input differs from the recorded revision: '+edit.path);
    value=patched(current,edit.changes,true);
    if(digest(value)!==edit.beforeSha256) throw Error('Undone input differs from its recorded hash: '+edit.path);
  }
  at(document,edit.keys.slice(0,-1))[edit.keys.at(-1)]=structuredClone(value);
}

export function loadRevisions(root) {
  const path=new URL('research/revisions/index.json',root);
  if(!fs.existsSync(path)) return [];
  const index=JSON.parse(fs.readFileSync(path,'utf8'));
  if(index.version!==1 || !Array.isArray(index.revisions)) throw Error('Invalid revision index');
  const seen=new Set();
  return index.revisions.map(entry=>{
    if(!/^[a-z0-9][a-z0-9-]{0,100}$/.test(entry.id) || seen.has(entry.id) || entry.path!==`research/revisions/${entry.id}.json`)
      throw Error('Invalid or duplicate revision ID/path');
    seen.add(entry.id);
    const bytes=fs.readFileSync(new URL(entry.path,root));
    if(createHash('sha256').update(bytes).digest('hex')!==entry.sha256) throw Error('Revision archive checksum mismatch');
    return expanded(JSON.parse(bytes));
  });
}

export function validateRevisionHistory(root) {
  const revisions=loadRevisions(root);
  if(revisions.length) execFileSync('python3',[fileURLToPath(new URL('scripts/revision_import.py',root)),fileURLToPath(root)],{encoding:'utf8'});
}

// Restore the full historical catalog for immutable audit tests. Current behavior
// tests must continue to use the current catalog, rather than this historical view.
export function beforeProgramRevisions(data,root) {
  const copy=structuredClone(data);
  for(const revision of loadRevisions(root).reverse()) {
    const index=copy.funds.findIndex(f=>f.id===revision.fundId);
    if(index<0) throw Error('Archived fund identity missing');
    copy.funds[index]=structuredClone(revision.priorFundRecord);
  }
  return copy;
}

export function inputBeforeRevisions(path,root,value=JSON.parse(fs.readFileSync(new URL(path,root),'utf8')),through) {
  for(const revision of loadRevisions(root).filter(r=>!through||r.reviewedOn<=through).reverse()) for(const edit of [...revision.edits].reverse()) {
    if(edit.path===path) undoEdit(value,edit);
  }
  return value;
}
