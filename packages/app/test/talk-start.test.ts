// Talk It Out starts steadily (owner's QA pass, 14 December 2026): a microphone that opens within
// a moment goes straight from Talk It Out to Recording, a longer wait says so, and Discard's room
// is held from the press to the end, so the line beside the button keeps one shape.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  MICROPHONE_WAIT_NOTICE_MS,
  discardState,
  recordingLabel,
  talkBoxLabel,
  talkControls,
} from "../src/describe/speech-setup.ts";

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../src/${path}`, import.meta.url)), "utf8");

test("Talk It Out says it waits for the microphone only after a moment", () => {
  assert.equal(MICROPHONE_WAIT_NOTICE_MS, 300);
  const label = "What you need, said or typed";
  const base = { listening: true, stopping: false, since: null, elapsedSeconds: 0 } as const;
  assert.equal(talkBoxLabel(label, { ...base, phase: "starting", waited: false }), label, "a quick open shows no waiting");
  assert.equal(talkBoxLabel(label, { ...base, phase: "starting", waited: true }), recordingLabel("starting"));
  assert.equal(talkBoxLabel(label, { ...base, phase: "recording", waited: false, since: 1, elapsedSeconds: 4 }), "Recording 0:04 of 3:00");
  assert.equal(talkBoxLabel(label, { ...base, phase: "idle", waited: false }), "Recording", "an example counts nothing");
  assert.equal(talkBoxLabel(label, { ...base, phase: null, waited: false }), "Listening");
  assert.equal(talkBoxLabel(label, { ...base, listening: false, phase: null, waited: false }), label);
  assert.equal(talkBoxLabel(label, { ...base, stopping: true, phase: "sending", waited: false }), label);
  const opening = talkControls("cloud", { agreed: true, listening: true, opening: true });
  assert.deepEqual([opening.action, opening.note], ["stop", ""], "the line keeps its room and says nothing yet");
  const waiting = talkControls("cloud", { agreed: true, listening: true, starting: true });
  assert.equal(waiting.note, "Waiting for the microphone. Nothing is recorded yet.");
  assert.equal(
    talkControls("ready", { listening: true, opening: true }).note,
    talkControls("ready", { listening: true }).note,
    "only cloud speech opens a microphone this way",
  );
});

test("Discard's room is held from the press of Talk It Out to the end of a cloud recording", () => {
  const listening = { cloud: true, listening: true, stopping: false } as const;
  assert.equal(discardState({ ...listening, phase: "starting" }), "live", "a recording being opened can be dropped");
  assert.equal(discardState({ ...listening, phase: "recording" }), "live");
  assert.equal(discardState({ ...listening, stopping: true, phase: "sending" }), "held", "on its way, it cannot be called back");
  assert.equal(discardState({ ...listening, phase: "idle" }), "held", "an example records nothing to drop");
  assert.equal(discardState({ ...listening, listening: false, phase: "idle" }), "none");
  assert.equal(discardState({ cloud: false, listening: true, stopping: false, phase: null }), "none");
  const css = readFileSync(fileURLToPath(new URL("../../design-system/css/organisms.css", import.meta.url)), "utf8");
  assert.match(css, /\.rc-voice-aside > \[data-voice-discard="held"\] \{ visibility: hidden; \}/u);
  assert.match(css, /\.rc-voice-aside:has\(> \[data-voice-discard\]\) \{ grid-template-columns: minmax\(0, 1fr\) auto;/u);
  const talk = read("ui/TalkItOut.tsx");
  assert.match(talk, /disabled=\{discard === "held"\}/u, "a held Discard cannot be pressed");
  assert.match(talk, /aria-hidden=\{discard === "held" \|\| undefined\}/u, "nor is it read");
});
