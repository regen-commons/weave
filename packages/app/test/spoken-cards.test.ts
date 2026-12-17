// Needs and offers said aloud in the 14 December 2026 QA pass, and the cards they should make: one
// card for each thing said, its own words as the title and the rest below it, nothing said twice, no
// card for thanks, and the kinds of support the words name.
import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyAskStep, type AskKind } from "../src/intake/contracts.ts";
import { cardText, chunksFrom, keywordExtraction, suggestKinds } from "../src/intake/keywords.ts";
import { listPieces } from "../src/intake/typed-list.ts";
import { cardTitle, onlyCourtesy, spokenLines, spokenList } from "../src/intake/spoken.ts";
import { answerStep, reconcile } from "../src/intake/state.ts";

interface Card {
  title: string;
  description: string | null;
  kinds: string[];
}
/** The cards a recording makes, read as the step reads it: its lines, then the step's own rules. */
function cards(said: string, kind: AskKind = "needs"): Card[] {
  const step = answerStep(emptyAskStep(), kind, spokenList(said), "voice");
  const turn = step.turns[0]!;
  return reconcile(step, keywordExtraction(chunksFrom(turn.text, turn.id, kind), kind)).items.map((item) => ({
    title: item.value.title,
    description: item.value.description,
    kinds: [...item.value.capitalForms],
  }));
}
const titles = (said: string, kind: AskKind = "needs") => cards(said, kind).map((card) => card.title);

const LONG_NEED =
  "We need funding to train community members across our sites so that the people doing agroforestry, solar and waste work can record what they do, verify it with their neighbours, and show funders a trusted record of their impact over time.";

test("counted needs make one card each, with their own words", () => {
  const said = "The first thing we need is funding. The second thing we need is volunteers.";
  // The box keeps every word, one need a line.
  assert.deepEqual(spokenLines(said), ["The first thing we need is funding.", "The second thing we need is volunteers."]);
  assert.deepEqual(cards(said), [
    { title: "Funding.", description: null, kinds: ["financial"] },
    { title: "Volunteers.", description: null, kinds: ["social"] },
  ]);
  // Said without full stops, and in the shorter ways of counting.
  assert.deepEqual(titles("the first thing we need is funding the second thing we need is volunteers"), ["Funding", "Volunteers"]);
  assert.deepEqual(titles("the first thing is funding and the second is volunteers"), ["Funding", "Volunteers"]);
  assert.deepEqual(titles("so we need two things the first one is a water tank and the other thing we need is a fiscal host"), [
    "A water tank",
    "A fiscal host",
  ]);
  assert.deepEqual(titles("The first thing we can offer is our seed bank. The next thing we offer is grafting workshops.", "offers"), [
    "Our seed bank.",
    "Grafting workshops.",
  ]);
  // Counting that names a thing is not a counted opener.
  assert.deepEqual(titles("we need first aid kits and a stretcher"), ["First aid kits", "A stretcher"]);
  assert.equal(cardTitle("The first thing we need is funding"), "Funding");
  assert.equal(cardTitle("The first aid kit is broken"), "The first aid kit is broken");
});

test("thanks never makes a card, said with a full stop or without one", () => {
  for (const said of ["Thank you.", "Thanks so much!", "Okay, thank you for listening.", "Hi there", "That's all."])
    assert.ok(onlyCourtesy(said), said);
  for (const said of ["Thanks to our partners we have land.", "Please send volunteers.", "Hi-vis vests"]) assert.ok(!onlyCourtesy(said), said);
  // A list with no "we need" in it used to make a card of its thanks.
  assert.deepEqual(listPieces("Funding for solar panels. Volunteers for planting days. Thanks so much!", "needs"), [
    "Funding for solar panels.",
    "Volunteers for planting days.",
  ]);
  assert.deepEqual(titles("Funding for solar panels. Volunteers for planting days. Thank you."), [
    "Funding for solar panels.",
    "Volunteers for planting days.",
  ]);
  assert.deepEqual(titles("we need developers to build the platform and someone to do verification thanks"), [
    "Developers to build the platform",
    "Someone to do verification",
  ]);
});

test("two needs said in one breath, with a closing thanks, make two cards with their kinds", () => {
  assert.deepEqual(cards("we need funding for solar panels and we also need help with marketing and outreach thank you"), [
    { title: "Funding for solar panels", description: null, kinds: ["financial"] },
    { title: "Help with marketing and outreach", description: null, kinds: ["social"] },
  ]);
  assert.deepEqual(cards("we need developers to build the platform and someone to do verification thanks"), [
    { title: "Developers to build the platform", description: null, kinds: ["material", "intellectual", "experiential", "social"] },
    { title: "Someone to do verification", description: null, kinds: ["intellectual"] },
  ]);
  assert.deepEqual(cards("We can offer our software platform for free and we can also share verification know-how. Thanks so much.", "offers"), [
    { title: "Our software platform for free", description: null, kinds: ["material", "intellectual"] },
    { title: "Verification know-how.", description: null, kinds: ["intellectual", "experiential"] },
  ]);
});

test("a long need stays one card, its title cut between words and the rest read on below it", () => {
  const [card, ...rest] = cards(LONG_NEED);
  assert.deepEqual(rest, []);
  assert.ok(card!.title.length <= 140);
  assert.ok(LONG_NEED.toLocaleLowerCase().includes(card!.title.toLocaleLowerCase()), "the title is the person's words");
  assert.match(card!.title, /what they do$/u, "cut after a whole word, without the comma after it");
  // The description reads on from the cut: nothing said twice, nothing lost.
  assert.equal(card!.description, "verify it with their neighbours, and show funders a trusted record of their impact over time.");
  assert.equal(`${card!.title}, ${card!.description}`.toLocaleLowerCase(), LONG_NEED.replace(/^We need /u, "").toLocaleLowerCase());
  assert.deepEqual(card!.kinds, ["intellectual", "experiential", "financial"]);
  // The one rule for a card's text: a title that fits is the words, and a longer one goes on below.
  assert.deepEqual(cardText("Seedlings"), { title: "Seedlings", description: null });
  assert.deepEqual(cardText("word ".repeat(40)), { title: "word ".repeat(28).trim(), description: "word ".repeat(12).trim() });
  assert.deepEqual(cardText("x".repeat(400)), { title: "x".repeat(140), description: "x".repeat(200) }, "one long word is cut where it must be");
  assert.deepEqual(cardText(`${",".repeat(139)} seedlings`), { title: ",".repeat(139), description: "seedlings" }, "punctuation before a cut never leaves an empty title");
});

test("the missing kinds of support are named, and a denial still names none", () => {
  assert.deepEqual(suggestKinds("Help with marketing and outreach"), ["social"]);
  assert.deepEqual(suggestKinds("labour on weekends"), ["social"]);
  assert.deepEqual(suggestKinds("two developers"), ["experiential", "social"]);
  assert.deepEqual(suggestKinds("a software platform"), ["material", "intellectual"]);
  assert.deepEqual(suggestKinds("verification of our impact records"), ["intellectual"]);
  assert.deepEqual(suggestKinds("we do not need developers or marketing"), []);
  // The step reads the same kinds from a typed card.
  assert.deepEqual(keywordExtraction(chunksFrom("Help with marketing and outreach", "a", "needs"), "needs").items[0]!.value.capitalForms, ["social"]);
});
