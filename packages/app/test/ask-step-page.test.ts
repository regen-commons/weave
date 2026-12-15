// The needs and offers steps after the owner's QA pass of 14 December 2026: what was said can be
// copied once it has left the box, a removal's Undo lasts only while it is fresh, the line about
// dashed suggestions is gone from sight, Continue is held in the same frame as listening, and
// Continue keeps the cards as the next page is drawn rather than before.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { addedStatus, lastSaid, shownItems } from "../src/intake/ask-page.ts";
import { emptyAskStep } from "../src/intake/contracts.ts";
import { addEntry } from "../src/intake/entries.ts";
import { answerStep, decide, returnWords } from "../src/intake/state.ts";

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../src/${path}`, import.meta.url)), "utf8");

test("the status line after an add says how many, and nothing about dashes", () => {
  assert.equal(addedStatus(2, "needs"), "2 needs added.");
  assert.equal(addedStatus(1, "needs"), "1 need added.");
  assert.equal(addedStatus(3, "offers"), "3 offers added.");
  assert.equal(addedStatus(0, "offers"), "Added.");
  const page = read("pages/AskStep.tsx");
  assert.doesNotMatch(page, /Dashed/u, "the visible line about dashed suggestions is gone");
  // The suggested kinds' Remove still explains what dashed means, to assistive technology only,
  // via `hidden` so `aria-describedby` reads it without leaving an orphaned line in browse order.
  assert.match(page, /<p hidden id=\{part\("hint"\)\}>\s*\{note\}/u);
  assert.match(page, /noteId=\{note \? part\("hint"\) : undefined\}/u);
  assert.match(read("ui/AskCard.tsx"), /aria-describedby=\{pencil \? noteId : undefined\}/u);
});

test("a card removed here shows its Undo, and one removed before does not, though both stay removed", () => {
  let step = addEntry(addEntry(addEntry(emptyAskStep(), "Seedlings"), "A water pump"), "Volunteers");
  const [earlier, now, kept] = step.items.map((item) => item.id) as [string, string, string];
  step = decide(decide(step, earlier, "removed"), now, "removed");
  const shown = shownItems(step, new Set([now]));
  assert.deepEqual(
    shown.map((item) => item.id),
    [now, kept],
    "the fresh removal keeps its row with Undo; the earlier one is out of sight",
  );
  assert.deepEqual(
    shownItems(step, new Set()).map((item) => item.id),
    [kept],
    "after leaving the step, or the next Add To List, no Removed row shows",
  );
  // The record stays, so the same words are never suggested again.
  assert.equal(step.items.filter((item) => item.decision === "removed").length, 2);
  // An Undo brings the card back whether or not its row was still in the set.
  assert.deepEqual(
    shownItems(decide(step, now, "pencil"), new Set()).map((item) => item.id),
    [now, kept],
  );
});

test("the page forgets fresh removals and what was said only after an add commits, or when talking again", () => {
  const page = read("pages/AskStep.tsx");
  const add = page.slice(page.indexOf("async function addToList"), page.indexOf("const known = new Set"));
  const afterCommit = add.slice(add.indexOf("Those words could not be added."));
  assert.match(afterCommit, /setRemovedHere\(new Set\(\)\)/u, "Add To List ends the chance to undo earlier removals after commit succeeds");
  assert.match(afterCommit, /setSaidTurn\(via === "voice" \? \(added \?\? null\) : null\)/u);
  // An Undo that holds the focus goes with its row, so the focus moves first.
  assert.match(afterCommit, /activeElement\?\.id\.endsWith\("-undo"\)/u);
  assert.doesNotMatch(add.slice(0, add.indexOf("Those words could not be added.")), /setRemovedHere|setSaidTurn/u, "a failed commit keeps Undo rows and What you said");
  const talk = page.slice(page.indexOf("async function talk()"), page.indexOf("const mode = speechMode"));
  assert.match(talk, /setSaidTurn\(null\)/u, "talking again replaces what was said");
  // The set lives in the list's own state, so leaving the step (Continue, or Back and return) drops it.
  assert.match(page, /useState<ReadonlySet<string>>/u);
  assert.match(page, /setRemovedHere\(\(ids\) => new Set\(ids\)\.add\(item\.id\)\)/u);
});

test("what the last recording added can be read and copied, and typed words are not repeated", () => {
  let step = answerStep(emptyAskStep(), "needs", "Native seedlings\nA water pump", "voice");
  const spoken = step.turns.at(-1)!.id;
  assert.equal(lastSaid(step, spoken), "Native seedlings\nA water pump");
  assert.equal(lastSaid(step, null), "", "nothing until a recording has added to the list");
  step = answerStep(step, "needs", "Volunteers", "typed");
  assert.equal(lastSaid(step, step.turns.at(-1)!.id), "", "typed words were in sight as they were typed");
  // A reading that failed puts the words back in the box, and the line goes with the turn.
  assert.equal(lastSaid(returnWords(step, spoken), spoken), "");
  const page = read("pages/AskStep.tsx");
  assert.match(page, /What you said:\s*\{said\.split\("\\n"\)/u);
  assert.match(page, /navigator\.clipboard\.writeText\(text\)/u);
  assert.match(page, /"Copied\."/u);
  // The words are the draft's own turn: the line stores nothing of its own.
  assert.doesNotMatch(page, /localStorage|sessionStorage/u);
});

test("Continue and the cards are held in the same frame as Talk It Out turns to Stop", () => {
  const page = read("pages/AskStep.tsx");
  assert.match(page, /useLayoutEffect\(\(\) => \{\s*onWorking\(held\);/u);
  assert.doesNotMatch(page, /useEffect\(\(\) => \{\s*onWorking\(held\);/u);
});

test("Continue keeps the cards as the next page is drawn, so the page leaves looking as it was", () => {
  const page = read("pages/AskStep.tsx");
  const next = page.slice(page.indexOf("function next()"), page.indexOf("// Rendered now"));
  // The kept list is given to the move, not changed before it.
  assert.match(next, /navigate\([\s\S]*?, false, false, \(\) =>\s*controller\.change\(/u);
  assert.equal(next.match(/controller\.change/gu)?.length, 1);
  const router = read("router.tsx");
  const navigate = router.slice(router.indexOf("export function navigate"), router.indexOf("/** Steps back through history"));
  // The change runs inside the update the transition draws, and at once on every path that draws none.
  assert.match(navigate, /const update = \(\) => \{\s*before\?\.\(\);/u);
  assert.match(navigate, /if \(to === here\) \{\s*before\?\.\(\);\s*return;/u);
  assert.match(navigate, /if \(to === pendingTarget\) return;/u, "a double-click before commit never queues a duplicate pushState");
  assert.match(navigate, /if \(still\) \{\s*pendingTarget = null;\s*update\(\);\s*\} else draw\(update, here, to\);/u);
  const draw = router.slice(router.indexOf("function draw("), router.indexOf("/** The page on screen"));
  assert.match(draw, /if \(still \|\| !document\.startViewTransition\) \{\s*update\(\);/u, "reduced motion and no view transitions run it at once");
  assert.match(draw, /document\.startViewTransition\(\(\) => \{\s*if \(mine === drawing\) pendingTarget = null;\s*flushSync\(update\);\s*\}\)/u, "a skipped or cut-short transition still runs its update");
  assert.match(draw, /transition\.updateCallbackDone\.catch\(\(\) => undefined\)/u, "a throwing callback never leaks an unhandled rejection");
});
