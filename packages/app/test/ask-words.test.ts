import assert from "node:assert/strict";
import test from "node:test";
import { askWords, formWords, hasSecondLine, openedForm, splitWords, wordsInForm } from "../src/intake/ask-words.ts";
import { cardText } from "../src/intake/keywords.ts";
import { addEntry } from "../src/intake/entries.ts";
import { projectPageAsks } from "../src/intake/project-page.ts";
import { emptyAskStep } from "../src/describe/blank.ts";
import { askText } from "../src/intake/presentation.ts";
import { AskFormSchema, EMPTY_ASK } from "../src/intake/contracts.ts";
import { changeStep, formFromAsk, keepEditor, parseAskForm } from "../src/intake/state.ts";

const LONG = "Native mangrove and reed seedlings for two hectares of riverbank, grown from local seed and ready to plant out before the March rains begin and with help to plant them";

test("a need is one text however it was stored: repeated whole, read on from the cut, or short", () => {
  assert.ok(LONG.length > 140 && LONG.length <= 200);
  assert.deepEqual(askWords("A water pump", null), { text: "A water pump", more: null });
  assert.deepEqual(askWords("A water pump", "A water pump "), { text: "A water pump", more: null }, "the same words twice are said once");
  // Typed on the step: the description holds all of it. Spoken or pasted: it reads on from the cut.
  const typed = addEntry(emptyAskStep(), LONG).items[0]!.value;
  assert.deepEqual(askWords(typed.title, typed.description), { text: LONG, more: null });
  const spoken = cardText(LONG);
  assert.ok(!spoken.description!.startsWith(spoken.title));
  assert.deepEqual(askWords(spoken.title, spoken.description), { text: LONG, more: null });
  // From a project's page, whose description keeps the "We need" the title leaves out.
  const page = projectPageAsks(`We need ${LONG.charAt(0).toLowerCase()}${LONG.slice(1)}.`, "project").needs[0]!.value;
  assert.match(page.description!, /^We need /u);
  assert.equal(askWords(page.title, page.description).text, `${LONG}.`);
  assert.equal(askWords(page.title, page.description).more, null);
});

test("a second line a person wrote stays apart, and is never joined to the words above it", () => {
  assert.deepEqual(askWords("A water pump", "Solar, for the upper field"), { text: "A water pump", more: "Solar, for the upper field" });
  assert.deepEqual(askWords("Tools", "We have tools for six, and ten people come"), { text: "Tools", more: "We have tools for six, and ten people come" });
  const full = `${"A place to meet that holds everyone who comes along on a Saturday, with a kitchen, a covered yard and room for the children to play".slice(0, 139)}.`;
  assert.equal(askWords(full, "Near the river").more, "Near the river", "a title that ends its sentence was not cut");
});

test("words are stored within the record's limits and come back exactly", () => {
  assert.deepEqual(splitWords("  A water   pump "), { title: "A water pump", description: null });
  const stored = splitWords(LONG);
  assert.ok(stored.title.length <= 140 && LONG.startsWith(stored.title) && !stored.title.endsWith(","));
  assert.equal(stored.description, LONG);
  for (const text of ["a", "x".repeat(140), "x".repeat(141), `${"word ".repeat(39)}end`, LONG])
    assert.equal(askWords(splitWords(text).title, splitWords(text).description).text.toLowerCase(), text.toLowerCase());
});

test("the form holds one field's words as typed, at any length, and asks for a second line only where there is one", () => {
  let form = { ...formFromAsk(), title: "", description: "" };
  for (let length = 0; length <= LONG.length; length++) {
    form = { ...form, ...wordsInForm(LONG.slice(0, length)) };
    assert.equal(formWords(form), LONG.slice(0, length));
    assert.ok(form.title.length <= 140);
    assert.equal(hasSecondLine(form), false);
  }
  const saved = parseAskForm({ ...form, capitalForms: ["living"] }, "needs");
  assert.deepEqual([saved.title, saved.description], [splitWords(LONG).title, LONG]);
  assert.equal(formWords(formFromAsk(saved)), LONG, "opened again, the field holds all of it");
  // Shortened below a title's length, nothing of the longer words is left behind.
  assert.deepEqual([parseAskForm({ ...form, ...wordsInForm("Seedlings") }, "needs").description], [null]);
  const second = formFromAsk({ ...EMPTY_ASK, title: "A water pump", description: "Solar" });
  assert.equal(hasSecondLine(second), true);
  assert.deepEqual([parseAskForm(second, "needs").title, parseAskForm(second, "needs").description], ["A water pump", "Solar"]);
  assert.equal(parseAskForm({ ...second, description: " " }, "needs").description, null, "cleared, it is gone");
});

test("words too long for one field keep the two they were stored in, so nothing is lost", () => {
  const title = cardText(LONG).title, description = `and ${"more ".repeat(118)}words`;
  assert.ok(title.length + description.length > 600 && description.length <= 600);
  const form = { ...formFromAsk(), ...openedForm(title, description) };
  const saved = parseAskForm(form, "needs");
  assert.deepEqual([saved.title, saved.description], [title, description]);
  assert.ok(AskFormSchema.safeParse(form).success, "a device can keep it while it is edited");
});

test("earlier, longer words can be kept while another field changes, and new ones fit 200 characters", () => {
  const spoken = cardText(`${LONG} ${"and water them ".repeat(6)}`);
  const step = addEntry(emptyAskStep(), "Seeds"), item = step.items[0]!;
  const earlier = { ...step, items: [{ ...item, value: { ...item.value, ...spoken } }] };
  const open = (form: object) => changeStep(earlier, { editor: { id: item.id, form: { ...formFromAsk(earlier.items[0]!.value), ...form } } });
  const kept = keepEditor(open({ timeframe: "This spring" }), "needs").items[0]!.value;
  assert.equal(askWords(kept.title, kept.description).text, askWords(spoken.title, spoken.description).text);
  assert.equal(kept.timeframe, "This spring");
  assert.throws(() => keepEditor(open(wordsInForm("w ".repeat(120))), "needs"), /200 characters/u);
  assert.equal(askText(kept).split("\n")[0], askWords(spoken.title, spoken.description).text, "a copy of the card says it once, whole");
});
