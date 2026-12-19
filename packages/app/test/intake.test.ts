import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addAnswer,
  confirmDraft,
  DeviceDraftSchema,
  EMPTY_INITIATIVE,
  newDraft,
  revise,
} from "../src/describe/contracts.ts";
import {
  ASK_DESCRIPTION_LIMIT,
  AskSchema,
  AskStepSchema,
  CapitalFormSchema,
  parseExtraction,
  emptyAskStep,
  type AskForm,
  type AskStep,
} from "../src/intake/contracts.ts";
import {
  activeItems,
  answerStep,
  askFormProblem,
  parseAskForm,
  changeStep,
  commitPending,
  decide,
  formFromAsk,
  keepEditor,
  keepLink,
  question,
  hasEarlierInput,
  reconcile,
  returnWords,
  reviewStep,
  settleEarlierInput,
} from "../src/intake/state.ts";
import { candidateChunks, chunksFrom, keywordExtraction, suggestEntryKinds, suggestKinds } from "../src/intake/keywords.ts";
import { addEntry, keepPending, toggleKind } from "../src/intake/entries.ts";
import { asksWithoutKind, cardText, intakeComplete } from "../src/intake/finish.ts";
import { draftText } from "../src/describe/view.ts";
import { MemoryDraftRepository } from "../src/describe/repository.ts";
import {
  ASK_KINDS,
  cardsNote,
  changeKind,
  continueStep,
  entryId,
  kindFocus,
  sectionCount,
  suggestedEntry,
  suggestionNote,
} from "../src/intake/ask-page.ts";
import { askExtras } from "../src/intake/presentation.ts";
const build = (step: AskStep) =>
  reconcile(
    step,
    keywordExtraction(
      candidateChunks(
        step.turns.flatMap((turn) => chunksFrom(turn.text, turn.id)),
        step,
      ),
      "needs",
    ),
  );
const seed = () =>
  build(
    answerStep(
      emptyAskStep(),
      "needs",
      "Native seedlings; Tools and volunteers; Financial support for fencing",
    ),
  );
const allKept = (step: AskStep) => {
  for (const item of activeItems(step)) step = decide(step, item.id, "kept");
  return reviewStep(step);
};

test("legacy Describe drafts gain independent empty steps without losing words, files or identity", () => {
  const draft = addAnswer(newDraft(), "A synthetic initiative");
  const { needs: _needs, offers: _offers, ...legacy } = draft;
  const restored = DeviceDraftSchema.parse(legacy);
  assert.equal(restored.id, draft.id);
  assert.deepEqual(restored.turns, draft.turns);
  assert.deepEqual(restored.needs, emptyAskStep());
  assert.notEqual(restored.needs, restored.offers);
  const changed = revise(restored, { needs: answerStep(restored.needs, "needs", "Tools") });
  assert.equal(changed.offers.turns.length, 0);
  assert.equal(changed.inputVersion, draft.inputVersion);
});
test("all eight kinds can apply together and keyword mode never invents a kind or currency", () => {
  const text =
    "Living, material, intellectual, experiential, social, financial, cultural and spiritual support";
  const result = keywordExtraction(chunksFrom(text, crypto.randomUUID()), "needs");
  assert.deepEqual(new Set(result.items[0]!.value.capitalForms), new Set(CapitalFormSchema.options));
  assert.ok(AskSchema.safeParse(result.items[0]!.value).success);
  const unknown = keywordExtraction(
    chunksFrom("Something unusual we cannot classify", crypto.randomUUID()),
    "offers",
  ).items[0]!.value;
  assert.deepEqual(unknown.capitalForms, []);
  assert.equal(unknown.amount, null);
  assert.equal(unknown.urgency, null);
  assert.equal(AskSchema.safeParse(unknown).success, false);
});
test("overflow keeps only four cards in source order and preserved words can supply the next card after removal", () => {
  let step = build(
    answerStep(emptyAskStep(), "needs", "Seeds; Tools; Data; Skills; Partners; Cultural stories; Care"),
  );
  assert.equal(activeItems(step).length, 4);
  assert.equal(step.heard, 7);
  assert.equal(step.omitted, 3);
  assert.deepEqual(
    activeItems(step).map((item) => item.value.title),
    ["Seeds", "Tools", "Data", "Skills"],
  );
  step = decide(step, step.items[0]!.id, "removed");
  step = build(step);
  assert.equal(activeItems(step).length, 4);
  assert.ok(activeItems(step).some((item) => item.value.title === "Partners"));
  assert.ok(!activeItems(step).some((item) => item.value.title === "Seeds"));
  assert.throws(
    () => decide(step, step.items.find((item) => item.decision === "removed")!.id, "pencil"),
    /Four/,
  );
  assert.ok(step.turns[0]!.text.endsWith("Care"));
});
test("kept corrections and removed source chunks survive edits and repeated extraction", () => {
  let step = seed();
  const keptId = step.items[0]!.id;
  const removedId = step.items[1]!.id;
  step = changeStep(step, {
    editor: {
      id: keptId,
      form: {
        ...formFromAsk(step.items[0]!.value),
        title: "Seedlings confirmed by us",
        capitalForms: ["living", "material"],
      },
    },
  });
  step = keepEditor(step, "needs");
  step = decide(step, removedId, "removed");
  step = changeStep(
    step,
    {
      turns: step.turns.map((turn) => ({
        ...turn,
        text: "Different words about seedlings; Other tools and volunteers; More financial support",
      })),
    },
    true,
  );
  step = build(step);
  assert.equal(step.items.find((item) => item.id === keptId)!.value.title, "Seedlings confirmed by us");
  assert.deepEqual(step.items.find((item) => item.id === keptId)!.value.capitalForms, ["living", "material"]);
  assert.equal(step.items.find((item) => item.id === removedId)!.decision, "removed");
  assert.equal(activeItems(step).length, 2);
  step = decide(step, removedId, "pencil");
  assert.equal(step.items.find((item) => item.id === removedId)!.decision, "pencil");
  step = decide(step, keptId, "removed");
  step = decide(step, keptId, "pencil");
  assert.equal(
    step.items.find((item) => item.id === keptId)!.decision,
    "kept",
    "Undo restores the previous kept decision",
  );
  step = build(step);
  assert.equal(step.items.find((item) => item.id === keptId)!.value.title, "Seedlings confirmed by us");
});
test("manual entry validates amounts, all kinds and exclusive open terms while preserving incomplete raw values", () => {
  let step = changeStep(emptyAskStep(), {
    mode: "manual",
    editor: {
      id: null,
      form: {
        ...formFromAsk(),
        title: "Tools",
        capitalForms: ["material", "financial"],
        amountMin: "12,",
        currency: "BR",
      },
    },
  });
  assert.throws(() => keepEditor(step, "needs"));
  assert.equal(step.editor!.form.amountMin, "12,");
  step = changeStep(step, {
    editor: {
      id: null,
      form: {
        ...step.editor!.form,
        amountMin: "1200.50",
        amountMax: "1500",
        currency: "brl",
        exchangeTerms: ["gift", "exchange"],
      },
    },
  });
  step = keepEditor(step, "needs");
  assert.deepEqual(step.items[0]!.value.amount, { min: 1200.5, max: 1500, currency: "BRL" });
  assert.equal(step.items[0]!.decision, "kept");
  assert.equal(reviewStep(step).reviewedVersion, 0);
  assert.throws(() => AskSchema.parse({ ...step.items[0]!.value, exchangeTerms: ["gift", "open"] }));
  assert.throws(() => AskSchema.parse({ ...step.items[0]!.value, capitalForms: ["material"] }));
  assert.throws(() =>
    AskSchema.parse({ ...step.items[0]!.value, amount: { min: 20, max: 10, currency: "USD" } }),
  );
});
test("manual entry and undo enforce the same four-card rule; invalid mutations leave the step intact", () => {
  let step = allKept(build(answerStep(emptyAskStep(), "needs", "Seeds; Tools; Data; Skills; Partners")));
  const original = step;
  step = changeStep(step, {
    editor: { id: null, form: { ...formFromAsk(), title: "One more", capitalForms: ["social"] } },
  });
  assert.throws(() => keepEditor(step, "needs"), /Four/);
  assert.equal(activeItems(original).length, 4);
  // Two more would pass the stored limit of five, which no list may do.
  assert.throws(() =>
    AskStepSchema.parse({
      ...original,
      items: [
        ...original.items,
        { ...original.items[0], id: crypto.randomUUID() },
        { ...original.items[0], id: crypto.randomUUID() },
      ],
    }),
  );
});
test("a list stored with five stays readable and saveable, and takes no fifth again once one is removed", () => {
  // A card saved before the limit moved to four: five kept needs.
  const four = allKept(build(answerStep(emptyAskStep(), "needs", "Seeds; Tools; Data; Skills")));
  const fifth = { ...four.items[0]!, id: crypto.randomUUID(), fingerprint: "partners", value: { ...four.items[0]!.value, title: "Partners" } };
  const five = AskStepSchema.parse({ ...four, items: [...four.items, fifth] });
  assert.equal(activeItems(five).length, 5);
  assert.equal(sectionCount(five), "5 of 4");
  // Readable and saveable: it passes review, and each card can still be changed and kept.
  assert.equal(reviewStep(five).reviewedVersion, five.inputVersion);
  const edited = keepEditor(
    changeStep(five, { editor: { id: fifth.id, form: { ...formFromAsk(fifth.value), title: "Partners nearby" } } }),
    "needs",
  );
  assert.equal(activeItems(edited).length, 5);
  assert.equal(edited.items.at(-1)!.value.title, "Partners nearby");
  assert.equal(continueStep(five).ok, true);
  // No way adds another: by hand, from the editor, or from words.
  assert.throws(() => addEntry(five, "One more"), /Four is the limit/);
  assert.throws(
    () => keepEditor(changeStep(five, { editor: { id: null, form: { ...formFromAsk(), title: "One more" } } }), "needs"),
    /Four is the limit/,
  );
  const heard = build(answerStep(five, "needs", "A greenhouse"));
  assert.equal(activeItems(heard).length, 5);
  assert.ok(!heard.items.some((item) => item.value.title === "A greenhouse"));
  // Removing one leaves four, which is full: the fifth place does not come back.
  const removed = decide(five, fifth.id, "removed");
  assert.equal(activeItems(removed).length, 4);
  assert.throws(() => addEntry(removed, "One more"), /Four is the limit/);
  assert.throws(() => decide(removed, fifth.id, "pencil"), /Four is the limit/);
});
test("a description written now is held to 200 characters, and an earlier longer one stays as it is", () => {
  const step = allKept(build(answerStep(emptyAskStep(), "needs", "Seeds")));
  const item = step.items[0]!;
  const long = "d".repeat(ASK_DESCRIPTION_LIMIT + 1);
  const open = (current: typeof step, description: string, title = current.items[0]!.value.title) =>
    changeStep(current, { editor: { id: item.id, form: { ...formFromAsk(current.items[0]!.value), description, title } } });
  assert.throws(() => keepEditor(open(step, long), "needs"), /200 characters/);
  assert.equal(keepEditor(open(step, "d".repeat(ASK_DESCRIPTION_LIMIT)), "needs").items[0]!.value.description!.length, 200);
  // An earlier card with 600 characters: other fields can change while the description stays.
  const earlier = AskStepSchema.parse({ ...step, items: [{ ...item, value: { ...item.value, description: "e".repeat(600) } }] });
  const kept = keepEditor(open(earlier, "e".repeat(600), "Seeds for spring"), "needs");
  assert.equal(kept.items[0]!.value.title, "Seeds for spring");
  assert.equal(kept.items[0]!.value.description!.length, 600);
  assert.throws(() => keepEditor(open(earlier, `${"e".repeat(599)}!`), "needs"), /200 characters/);
  // Words and quick adds are cut to the limit.
  // A card read from words no longer repeats its title below it (QA, 14 December 2026): the title
  // holds as many as fit, and the description reads on from there, held to its 200 characters.
  const read = keywordExtraction([{ key: "a:0", text: "w".repeat(500) }], "needs").items[0]!.value;
  assert.equal(read.title, `W${"w".repeat(139)}`, "a title starts with a capital");
  assert.equal(read.description, "w".repeat(200));
});
test("unfinished answer/link/editor input survives storage and text recovery without silently committing other fields", async () => {
  let step = seed();
  const id = step.turns[0]!.id;
  step = changeStep(
    step,
    {
      composer: "Unfinished answer",
      pendingLink: "https://example.org",
      answerEdits: { [id]: "Unfinished changed words" },
      editor: {
        id: step.items[0]!.id,
        form: { ...formFromAsk(step.items[0]!.value), description: "Unfinished card correction" },
      },
    },
    true,
  );
  const linked = keepLink(step);
  assert.equal(linked.composer, "Unfinished answer");
  assert.equal(linked.answerEdits[id], "Unfinished changed words");
  const repository = new MemoryDraftRepository();
  const draft = revise(newDraft(), { needs: linked });
  await repository.save(draft, null);
  const restored = (await repository.load())!;
  assert.equal(restored.needs.editor!.form.description, "Unfinished card correction");
  assert.ok(draftText(restored).includes("Unfinished answer"));
  assert.ok(draftText(restored).includes("Unfinished card correction"));
  assert.throws(() => reviewStep(restored.needs), /unfinished/);
  assert.throws(() => commitPending({ ...step, pendingLink: "javascript:alert(1)" }, "needs"));
});
test("continuing rejects pencil, stale or open edits; an empty step and manually completed cards can continue", () => {
  const step = seed();
  assert.throws(() => reviewStep(step), /pencil/);
  const done = allKept(step);
  assert.equal(done.reviewedVersion, done.inputVersion);
  const edited = changeStep(done, { composer: "New words" }, true);
  assert.equal(edited.reviewedVersion, null);
  const committed = commitPending(edited, "needs");
  assert.throws(() => reviewStep(committed), /changed/);
  assert.equal(reviewStep(emptyAskStep()).reviewedVersion, 0);
  const manual = changeStep(committed, { mode: "manual" });
  assert.equal(reviewStep(manual).reviewedVersion, manual.inputVersion);
});
test("money gets one nudge and no question asks for an extra initiative field", () => {
  const step = build(answerStep(emptyAskStep(), "needs", "Financial support for tools"));
  assert.match(question(step, "needs"), /^Money is/);
  const answered = answerStep(step, "needs", "A partner for learning");
  assert.equal(answered.moneyNudgeSeen, true);
  assert.equal(question(answered, "needs"), "Anything else you need?");
});
test("Finish requires all three checked steps and copies only kept card data", () => {
  let draft = newDraft();
  draft = confirmDraft(
    revise(draft, { proposal: { ...EMPTY_INITIATIVE, name: "Orchard circle" }, proposalVersion: 0 }),
  );
  let needs = seed();
  needs = decide(needs, needs.items[1]!.id, "removed");
  needs = allKept(needs);
  draft = revise(draft, { needs, offers: reviewStep(emptyAskStep()) });
  assert.equal(intakeComplete(draft), true);
  const text = cardText(draft);
  assert.ok(text.includes("Native seedlings"));
  assert.ok(!text.includes("Tools and volunteers"));
  assert.ok(text.includes("Not shared"));
  const changed = revise(draft, { offers: changeStep(draft.offers, { pendingLink: "https://" }, true) });
  assert.equal(intakeComplete(changed), false);
  assert.throws(() => cardText(changed));
  assert.equal(intakeComplete(revise(draft, { composer: "Changed initiative words" }, true)), false);
});

test("comma-separated asks preserve numeric punctuation and explicit offers never become needs", () => {
  const chunks = chunksFrom(
    "We need seedlings, someone who can map the water, and fencing for R$ 60,000",
    crypto.randomUUID(),
  );
  assert.equal(chunks.length, 3);
  assert.ok(chunks[2]!.text.includes("60,000"));
  const mixed = chunksFrom("We offer tools; We need seedlings; A workshop", crypto.randomUUID());
  assert.deepEqual(
    keywordExtraction(mixed, "needs").items.map((item) => item.value.title),
    ["Seedlings", "A workshop"],
  );
  assert.deepEqual(
    keywordExtraction(mixed, "offers").items.map((item) => item.value.title),
    ["Tools", "A workshop"],
  );
});
test("model extraction rejects invented or repeated sources and excessive counts", () => {
  const chunks = chunksFrom("Tools; Seedlings", crypto.randomUUID());
  const result = keywordExtraction(chunks, "needs");
  assert.deepEqual(parseExtraction(result, chunks), result);
  assert.throws(
    () =>
      parseExtraction(
        {
          ...result,
          items: result.items.map((item, index) => (index ? item : { ...item, sourceKey: "invented" })),
        },
        chunks,
      ),
    /source/,
  );
  assert.throws(
    () => parseExtraction({ ...result, items: [result.items[0], result.items[0]] }, chunks),
    /source/,
  );
  assert.throws(() => parseExtraction({ ...result, heard: 99 }, chunks), /limit/);
  assert.throws(() => parseExtraction({ items: [], heard: 1 }, chunks), /limit/);
});
test("equipment needs keep the Material kind in plural, in Portuguese and by the name of the machine", () => {
  for (const words of [
    "Gardening equipments",
    "Equipamentos de irrigação",
    "A water pump",
    "A tractor and other machinery",
    "Shovels and wheelbarrows",
    "Uma ferramenta para a horta",
    "Two trucks for the harvest",
    "A greenhouse for seedlings",
  ])
    assert.ok(suggestKinds(words).includes("material"), words);
  assert.ok(!suggestKinds("We grow pumpkins").includes("material"), "a pumpkin is not a pump");
});
test("kinds come from whole words in any script, so água is water and careço is not care", () => {
  for (const words of ["Precisamos de água para a horta", "Água da chuva", "Ajuda na plantação"])
    assert.deepEqual(suggestKinds(words), ["living"], words);
  assert.deepEqual(suggestKinds("Careço de ferramentas"), ["material"], "careço is not care");
});
test("Portuguese art words keep the Cultural kind as whole words", () => {
  for (const words of ["Um projeto artístico", "Oficinas artísticas para jovens"])
    assert.ok(suggestKinds(words).includes("cultural"), words);
});
test("explicitly denied support is not suggested for needs or offers", () => {
  for (const words of [
    "We don't need money",
    "We don't offer money",
    "We don’t need money",
    "We do not offer funding",
    "We no longer offer grants",
    "We never offer money",
    "Money is not needed",
    "Money isn’t needed",
    "No tools or seeds",
    "We need neither tools nor seeds",
    "We don't need rainwater",
    "We don't offer tools at no cost",
    "We do not offer no-fee training",
  ])
    assert.deepEqual(suggestKinds(words), [], words);
});
test("positive assertions keep their kinds beside a denied need or offer", () => {
  for (const words of [
    "We don't need money. We need rainwater for the garden.",
    "We don't offer money. We offer seeds for the garden.",
    "We don't need money; we need seeds.",
    "We don’t need money! We need seeds.",
    "We don't need money\nWe need seeds",
    "We don't need money, but we need seeds.",
    "We don't offer money but offer seeds.",
    "We don't need money, we need seeds.",
    "We need seeds and we don't need money.",
    "We need seeds, not money.",
    "We need seeds and not money.",
  ])
    assert.deepEqual(suggestKinds(words), ["living"], words);
  assert.deepEqual(suggestKinds("We don't need anything but money"), [], "but does not assert a new need");
  assert.deepEqual(suggestKinds("We don't offer money, tools or seeds"), [], "a denied list stays denied");
  assert.deepEqual(suggestKinds("We don't need money or offer tools"), [], "or does not assert a new offer");
  assert.deepEqual(suggestKinds("We don't need money. We offer money."), ["financial"]);
  assert.deepEqual(suggestKinds("We need tools but don't need money"), ["material"]);
  assert.deepEqual(suggestKinds("We offer seeds but no money"), ["living"]);
  assert.deepEqual(suggestKinds("We need money and no tools"), ["financial"]);
});
test("positive wording, additive not only and amount punctuation retain support suggestions", () => {
  assert.deepEqual(suggestKinds("We need not only tools but also seeds"), ["living", "material"]);
  assert.deepEqual(suggestKinds("We don't just need money, we need tools too"), ["material", "financial"]);
  assert.deepEqual(suggestKinds("We can't just offer seeds"), ["living"]);
  assert.deepEqual(suggestKinds("We cannot only offer seeds"), ["living"]);
  assert.deepEqual(suggestKinds("We need tools for a no-till garden"), ["material"]);
  for (const words of [
    "We offer tools at no cost",
    "We offer no-cost tools",
    "We offer tools with no fee",
    "We offer no-fee tools",
    "We offer tools without cost",
    "We need tools at no cost",
  ])
    assert.deepEqual(suggestKinds(words), ["material"], words);
  assert.deepEqual(suggestKinds("We can share seeds with no charge"), ["living"]);
  assert.deepEqual(suggestKinds("We need USD 5,000.50 for tools"), ["material", "financial"]);
  assert.deepEqual(suggestKinds("We need money no later than June"), ["financial"]);
  assert.deepEqual(suggestKinds("Precisamos de água para a horta"), ["living"]);
  assert.deepEqual(suggestKinds("We can share rainwater for the garden"), ["living"]);
  assert.deepEqual(suggestKinds("Rainwaterproof covers"), [], "rainwater remains a whole word");
});
test("research and data about soil, water or land suggest Intellectual, not a living resource", () => {
  for (const words of [
    "We need open research and soil test data.",
    "We offer open research and soil test data.",
    "We need soil health data",
    "We need data on soil moisture",
    "We offer research about water quality",
    "We need a land use map",
    "Precisamos de dados sobre a água",
  ])
    assert.deepEqual(suggestKinds(words), ["intellectual"], words);
});
test("actual soil, seeds and water keep Living beside data about them", () => {
  for (const words of [
    "We need soil for the garden beds",
    "We offer topsoil and compost",
    "We can share seeds and rainwater for the garden.",
    "We need water for the nursery",
    "Precisamos de água para a horta",
  ])
    assert.deepEqual(suggestKinds(words), ["living"], words);
  assert.deepEqual(suggestKinds("We need topsoil and soil test data"), ["living", "intellectual"]);
  assert.deepEqual(suggestKinds("We can share soil and water quality data"), ["living", "intellectual"],
    "an ambiguous list keeps Living for the person to check");
  assert.deepEqual(suggestKinds("We need seeds, tools and research on seed saving"), ["living", "material", "intellectual"]);
  assert.deepEqual(suggestKinds("Precisamos de água e dados sobre o solo"), ["living", "intellectual"]);
  assert.deepEqual(suggestKinds("We don't need soil data. We need seeds."), ["living"], "negation still applies");
  assert.deepEqual(suggestKinds("We don't need money. We need soil test data."), ["intellectual"]);
});
test("a reviewed kind on soil data survives Keep, rebuilding and a device reload", async () => {
  for (const kind of ASK_KINDS) {
    const words = `We ${kind === "needs" ? "need" : "offer"} open research and soil test data.`;
    let step = addEntry(emptyAskStep(), words);
    const item = step.items[0]!;
    assert.deepEqual(item.value.capitalForms, ["intellectual"]);
    step = keepPending(toggleKind(step, item.id, "living"));
    const rebuilt = reconcile(step, keywordExtraction([{ key: "soil", text: words }], kind));
    assert.deepEqual(rebuilt.items.filter((entry) => entry.decision === "kept").map((entry) => entry.value.capitalForms),
      [["living", "intellectual"]]);
    const repository = new MemoryDraftRepository();
    await repository.save(DeviceDraftSchema.parse({ ...newDraft(), [kind]: rebuilt }), null);
    const reloaded = (await repository.load())![kind].items.find((entry) => entry.id === item.id)!;
    assert.deepEqual(reloaded.value.capitalForms, ["living", "intellectual"]);
    assert.equal(reloaded.decision, "kept");
  }
});
test("denied support stays in the person's words and manual kinds survive Keep and rebuilding", () => {
  for (const kind of ASK_KINDS) {
    const words = `We don't ${kind === "needs" ? "need" : "offer"} money`;
    let step = addEntry(emptyAskStep(), words);
    const item = step.items[0]!;
    assert.equal(item.value.title, words);
    assert.deepEqual(item.value.capitalForms, []);
    assert.equal(item.value.amount, null);
    assert.equal(item.value.timeframe, null);
    assert.equal(item.value.placeScope, "anywhere");
    step = keepPending(toggleKind(step, item.id, "financial"));
    const rebuilt = reconcile(step, keywordExtraction([], kind));
    assert.deepEqual(rebuilt.items[0]!.value.capitalForms, ["financial"]);
    assert.equal(rebuilt.items[0]!.decision, "kept");
    const extracted = keywordExtraction([{ key: "negated", text: words }], kind).items[0]!;
    assert.deepEqual(extracted.value.capitalForms, []);
    assert.equal(extracted.value.amount, null);
  }
});
test("quick add keeps the person's words, suggests kinds in pencil and guards the list", () => {
  let step = addEntry(emptyAskStep(), "  Native seedlings and   fencing tools ");
  const entry = step.items[0]!;
  assert.equal(entry.value.title, "Native seedlings and fencing tools");
  assert.equal(entry.value.description, null);
  assert.equal(entry.decision, "pencil");
  assert.equal(entry.sourceKey, null);
  assert.deepEqual(entry.value.capitalForms, ["living", "material"]);
  assert.deepEqual(suggestKinds("Something unusual we cannot classify"), []);
  assert.equal(step.inputVersion, 0);
  assert.throws(() => addEntry(step, "   "), /few words/);
  assert.throws(() => addEntry(step, "native seedlings AND fencing tools"), /already/);
  const long = "Help ".repeat(60).trim();
  step = addEntry(step, long);
  assert.equal(step.items[1]!.value.title.length, 139);
  assert.ok(step.items[1]!.value.title.endsWith("Help"));
  assert.equal(step.items[1]!.value.description, long.slice(0, 200));
  assert.equal(addEntry(emptyAskStep(), "x".repeat(200)).items[0]!.value.title.length, 140);
  for (const words of ["A truck", "A map"]) step = addEntry(step, words);
  assert.throws(() => addEntry(step, "One more"), /Four/);
  step = decide(step, entry.id, "removed");
  assert.equal(activeItems(addEntry(step, "One more")).length, 4);
});
test("kinds are added and removed one at a time, in a stable order, and money leaves with Financial", () => {
  let step = addEntry(emptyAskStep(), "Something unusual we cannot classify");
  const { id } = step.items[0]!;
  assert.deepEqual(step.items[0]!.value.capitalForms, []);
  step = toggleKind(step, id, "social");
  step = toggleKind(step, id, "living");
  step = toggleKind(step, id, "financial");
  assert.deepEqual(step.items[0]!.value.capitalForms, ["living", "social", "financial"]);
  assert.equal(step.items[0]!.decision, "pencil");
  step = changeStep(step, {
    items: step.items.map((item) => ({
      ...item,
      value: { ...item.value, amount: { min: 10, max: 20, currency: "USD" } },
    })),
  });
  step = toggleKind(step, id, "financial");
  assert.deepEqual(step.items[0]!.value.capitalForms, ["living", "social"]);
  assert.equal(step.items[0]!.value.amount, null);
  step = decide(step, id, "removed");
  assert.throws(() => toggleKind(step, id, "living"), /no longer/);
  assert.throws(() => toggleKind(step, crypto.randomUUID(), "living"), /no longer/);
});
test("Continue keeps every entry in pencil, and an entry with no kind can stay on the device", () => {
  let step = addEntry(addEntry(emptyAskStep(), "Seedlings"), "Something unusual we cannot classify");
  assert.throws(() => reviewStep(step), /pencil/);
  const kept = keepPending(step);
  assert.ok(kept.items.every((item) => item.decision === "kept"));
  assert.deepEqual(kept.items[1]!.value.capitalForms, []);
  assert.equal(reviewStep(kept).reviewedVersion, kept.inputVersion);
  assert.equal(AskSchema.safeParse(kept.items[1]!.value).success, false);
  assert.equal(keepPending(kept), kept);
  step = decide(kept, kept.items[1]!.id, "removed");
  step = decide(step, kept.items[1]!.id, "pencil");
  assert.equal(step.items[1]!.decision, "kept");
  let draft = confirmDraft(
    revise(newDraft(), { proposal: { ...EMPTY_INITIATIVE, name: "Synthetic initiative" }, proposalVersion: 0 }),
  );
  draft = revise(draft, { needs: reviewStep(kept), offers: reviewStep(emptyAskStep()) });
  assert.equal(intakeComplete(draft), true);
  assert.deepEqual(
    asksWithoutKind(draft).map((entry) => [entry.kind, entry.title]),
    [["needs", "Something unusual we cannot classify"]],
  );
});
test("making cards from a conversation never drops or repeats an entry added by hand", () => {
  let step = addEntry(answerStep(emptyAskStep(), "needs", "Seeds; Tools; A meeting room"), "A meeting room");
  step = build(step);
  assert.deepEqual(
    activeItems(step).map((item) => item.value.title),
    ["A meeting room", "Seeds", "Tools"],
  );
  assert.equal(step.items[0]!.sourceKey, null);
  assert.equal(step.items[0]!.decision, "pencil");
  step = addEntry(step, "One");
  assert.throws(() => addEntry(step, "Two"), /Four/);
  step = build(changeStep(step, { items: step.items.filter((item) => item.sourceKey === null) }));
  assert.equal(activeItems(step).length, 4);
  assert.equal(activeItems(step).filter((item) => item.sourceKey === null).length, 2);
});

test("the needs and offers page counts its lists and tells assistive technology what a dashed kind means", () => {
  const empty = emptyAskStep();
  assert.equal(sectionCount(empty), "0 of 4");
  assert.equal(suggestionNote(empty), "");
  assert.equal(suggestionNote(addEntry(empty, "Something unusual we cannot classify")), "", "no kind, nothing dashed");
  const quick = addEntry(empty, "Seedlings");
  assert.equal(sectionCount(quick), "1 of 4");
  assert.equal(suggestedEntry(quick.items[0]!), false);
  const note = "This kind of support is a suggestion. Continue keeps it unless you remove it.";
  assert.equal(suggestionNote(quick), note);
  assert.equal(suggestionNote(keepPending(quick)), "", "kept kinds are no longer suggestions");
  const made = seed();
  assert.equal(suggestedEntry(made.items[0]!), true);
  assert.equal(suggestionNote(made), note);
  // Said only to assistive technology: the visible line under the list went (14 December 2026).
  assert.doesNotMatch(suggestionNote(made), /Dashed/u);
  assert.equal(sectionCount(decide(made, made.items[0]!.id, "removed")), `${made.items.length - 1} of 4`);
  assert.equal(entryId("x", "details"), "ask-x-details");
});

test("the page says when words still wait for cards", () => {
  assert.equal(
    cardsNote(answerStep(emptyAskStep(), "needs", "Native seedlings")),
    "Your words changed. Press Add To List to read them, then continue.",
  );
  const made = seed();
  assert.equal(cardsNote(made), "");
  const stale = commitPending(changeStep(made, { composer: "New words" }, true), "needs");
  assert.equal(cardsNote(stale), "Your words changed. Press Add To List to read them, then continue.");
  // Files are named only when the step holds some, as a draft from an earlier build may.
  const file = { id: crypto.randomUUID(), name: "list.txt", type: "text/plain", bytes: 4, blob: new Blob(["list"]) };
  assert.equal(
    cardsNote(changeStep(stale, { attachments: [file] }, true)),
    "Your words or files changed. Press Add To List to read them, then continue.",
  );
  assert.equal(cardsNote(changeStep(stale, { mode: "manual" })), "");
});

test("each step's Continue keeps every pencil entry in its list, and an empty list may continue", () => {
  const needs = addEntry(seed(), "A fence for the tree nursery");
  const offers = addEntry(emptyAskStep(), "A workshop on mapping water");
  for (const step of [needs, offers]) {
    const done = continueStep(step);
    if (!done.ok) throw new Error("The list should continue");
    assert.ok(done.step.items.every((item) => item.decision === "kept"));
    assert.equal(done.step.reviewedVersion, done.step.inputVersion);
  }
  assert.equal(continueStep(emptyAskStep()).ok, true);
  // Words still in the box stop the step, so nothing typed is left behind unseen.
  assert.deepEqual(continueStep(changeStep(offers, { composer: "Tools" })), {
    ok: false,
    blocker: { where: "talk", message: "Add what is in the box to your list, or clear the box, then continue." },
  });
  const blocker = (step: AskStep) => {
    const result = continueStep(step);
    if (result.ok) throw new Error("This list should be blocked");
    return result.blocker;
  };
  assert.deepEqual(blocker(changeStep(needs, { editor: { id: null, form: formFromAsk() } })), {
    where: "editor",
    message: "Keep or cancel the details you have open, then continue.",
  });
  assert.deepEqual(blocker(changeStep(needs, { composer: "More words" })), {
    where: "talk",
    message: "Add what is in the box to your list, or clear the box, then continue.",
  });
  assert.deepEqual(blocker(commitPending(changeStep(needs, { composer: "New words" }), "needs")), {
    where: "talk",
    message: "Your words changed. Press Add To List to read them, then continue.",
  });
  // Typing in the box is not a change to the list, so clearing it lets the page continue.
  assert.equal(continueStep(changeStep(changeStep(needs, { composer: "Half a thought" }), { composer: "" })).ok, true);
});

test("words whose reading failed go back into the box, and the list is as it was", () => {
  const made = allKept(seed());
  assert.equal(continueStep(made).ok, true);
  const added = commitPending(changeStep(made, { composer: "A greenhouse; a water tank" }), "needs", "voice");
  const turn = added.turns.at(-1)!;
  assert.equal(added.composer, "");
  assert.equal(continueStep(added).ok, false, "words added and not read hold the page");
  const back = returnWords(added, turn.id);
  assert.equal(back.composer, "A greenhouse; a water tank");
  assert.deepEqual(back.turns, made.turns);
  assert.deepEqual(back.items, made.items);
  assert.equal(cardsNote(back), "", "nothing waits on words the person cannot see");
  // The words are in the box, so the page still asks what to do with them, and clearing them continues.
  assert.equal(continueStep(back).ok, false);
  assert.equal(continueStep(changeStep(back, { composer: "" })).ok, true);
  assert.equal(returnWords(made, crypto.randomUUID()), made, "an unknown turn changes nothing");
  // Words typed meanwhile are kept, and the returned ones are not written over them.
  assert.equal(returnWords(changeStep(added, { composer: "Typed meanwhile" }), turn.id).composer, "Typed meanwhile");
});

test("a full list whose words were not read can read them again, and then continues", () => {
  // Four kept cards, and words that were added but whose reading never finished.
  const full = allKept(build(answerStep(emptyAskStep(), "needs", "Seeds; Tools; Data; Skills")));
  assert.equal(activeItems(full).length, 4);
  const stale = commitPending(changeStep(full, { composer: "A greenhouse" }), "needs");
  assert.notEqual(cardsNote(stale), "", "the page says words are waiting, so Add To List stays usable on a full list");
  assert.equal(continueStep(stale).ok, false);
  // Reading again adds nothing to a full list, and the list is then current.
  const read = build(stale);
  assert.equal(activeItems(read).length, 4);
  assert.deepEqual(activeItems(read).map((item) => item.value.title), ["Seeds", "Tools", "Data", "Skills"]);
  assert.equal(cardsNote(read), "");
  assert.equal(continueStep(read).ok, true, "nothing hidden holds the page");
});

test("what the earlier guided conversation left open is settled once, and nothing is lost", () => {
  const made = seed();
  const turn = made.turns[0]!;
  assert.equal(hasEarlierInput(made), false);
  assert.equal(settleEarlierInput(made), made);
  const open = changeStep(made, {
    answerEdits: { [turn.id]: "  A changed answer  " },
    pendingLink: "https://example.org/notes",
    composer: "Half a thought",
  });
  assert.equal(hasEarlierInput(open), true);
  const settled = settleEarlierInput(open);
  assert.equal(hasEarlierInput(settled), false);
  assert.equal(settled.turns[0]!.text, "A changed answer", "the changed answer is kept as changed");
  assert.deepEqual(settled.links, ["https://example.org/notes"], "a complete link is kept");
  assert.equal(settled.composer, "Half a thought");
  // A link that is not complete is not a link yet: its text goes into the box, where it can be seen.
  const half = settleEarlierInput(changeStep(made, { pendingLink: "example.org/notes", answerEdits: { [turn.id]: "   " } }));
  assert.deepEqual(half.links, []);
  assert.equal(half.composer, "example.org/notes");
  assert.equal(half.turns[0]!.text, turn.text, "an emptied answer keeps its earlier words");
});

test("changing a kind keeps a suggested card, so making cards again does not undo it", () => {
  const made = seed();
  const card = made.items[0]!;
  const kind = CapitalFormSchema.options.find((option) => !card.value.capitalForms.includes(option))!;
  const changed = changeKind(made, card.id, kind);
  const kept = changed.items.find((item) => item.id === card.id)!;
  assert.equal(kept.decision, "kept");
  assert.ok(kept.value.capitalForms.includes(kind));
  assert.deepEqual(
    build(changed).items.find((item) => item.id === card.id)?.value.capitalForms,
    kept.value.capitalForms,
  );
  const quick = addEntry(emptyAskStep(), "Seedlings");
  assert.equal(changeKind(quick, quick.items[0]!.id, "financial").items[0]!.decision, "pencil");
});

test("focus stays in its row after a kind is removed, and goes to Change Details after the last one", () => {
  assert.equal(kindFocus("x", ["living", "social"], "living"), "ask-x-kind-social-remove");
  assert.equal(kindFocus("x", ["living", "social"], "social"), "ask-x-kind-living-remove");
  assert.equal(kindFocus("x", ["living", "material", "social"], "material"), "ask-x-kind-social-remove");
  assert.equal(kindFocus("x", ["living"], "living"), "ask-x-more", "a kind is put back in Change Details");
});

test("a card shows only the details a person added", () => {
  const value = addEntry(emptyAskStep(), "Seedlings").items[0]!.value;
  assert.equal(askExtras(value, "needs"), "");
  assert.equal(
    askExtras(
      {
        ...value,
        amount: { min: 500, max: 500, currency: "USD" },
        placeScope: "region",
        exchangeTerms: ["gift", "paid"],
        status: "met",
      },
      "needs",
    ),
    "USD 500, Our region, Gift or Paid, Met",
  );
  assert.equal(askExtras({ ...value, urgency: "now", capacity: "Two days a month" }, "needs"), "Now");
  assert.equal(askExtras({ ...value, urgency: "now", capacity: "Two days a month" }, "offers"), "Two days a month");
});
test("setting Living aside for data words never leaves a statement with no kind", () => {
  for (const words of ["Precisamos de pesquisas sobre a água", "Precisamos de pesquisadores da terra",
    "We need soil test data", "We offer water quality research", "Precisamos de dados sobre a água"]) {
    const kinds = suggestKinds(words);
    assert.ok(kinds.length, words);
    if (!kinds.includes("living")) assert.ok(kinds.includes("intellectual"), words);
  }
  assert.deepEqual(suggestKinds("Precisamos de pesquisas sobre a água"), ["living"], "the released suggestion stays");
});
test("a need's title and description are separate statements for kinds of support", () => {
  assert.deepEqual(suggestEntryKinds("Soil", "Data from last year shows we need five tonnes"), ["living", "intellectual"]);
  assert.deepEqual(suggestEntryKinds("Seeds", "Methods to store them through winter"), ["living", "intellectual"]);
  assert.deepEqual(suggestEntryKinds("Soil test data", null), ["intellectual"]);
  assert.deepEqual(suggestEntryKinds("We don't need money", "Seeds for the garden"), ["living"]);
});

test("a failed save in the need and offer editor names the field it is about and says what to do (WCAG 3.3.1)", () => {
  const base: AskForm = { ...formFromAsk(), title: "Seedlings", exchangeTerms: ["gift"] };
  const money: AskForm = { ...base, capitalForms: ["financial"] };
  const problem = (form: AskForm) => {
    try {
      parseAskForm(form, "needs");
    } catch (error) {
      return askFormProblem(error);
    }
    assert.fail("the form should not have parsed");
  };
  assert.deepEqual(problem({ ...base, title: " " }), { field: "title", message: "Write a few words." });
  assert.deepEqual(problem({ ...money, amountMin: "1,000", currency: "USD" }), {
    field: "amountMin",
    message: "Use numbers with a dot for decimals, without grouping separators.",
  });
  assert.deepEqual(problem({ ...money, amountMax: "x", currency: "USD" }).field, "amountMax");
  assert.deepEqual(problem({ ...money, amountMin: "500", amountMax: "100", currency: "USD" }), {
    field: "amountMin",
    message: "Add an amount or range in order.",
  });
  assert.deepEqual(problem({ ...money, amountMin: "500", currency: "US" }), {
    field: "currency",
    message: "Use a three-letter currency code, such as USD.",
  });
  assert.deepEqual(problem({ ...base, exchangeTerms: [] }), { field: "exchangeTerms", message: "Choose at least one term." });
  assert.deepEqual(problem({ ...base, exchangeTerms: ["open", "gift"] }), {
    field: "exchangeTerms",
    message: "Open to anything includes the other terms.",
  });
  assert.deepEqual(askFormProblem(new Error("Four is the limit for each kind.")), { field: null, message: "Four is the limit for each kind." });
});
