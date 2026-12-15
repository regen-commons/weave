// What the 14 December 2026 QA pass said aloud on the describe step, and the fields it should fill:
// a bare web address, a global scope said inside a sentence, and an About it without the sentences
// those fields now hold or that only thank the listener.
import assert from "node:assert/strict";
import { test } from "node:test";
import { newDraft, type DeviceDraft } from "../src/describe/contracts.ts";
import { changeSaid, fieldsForm, fillFields, linkIn, saidText } from "../src/describe/fill.ts";
import { keywordSuggestion } from "../src/describe/keywords.ts";
import { saysGlobal, spokenWhere } from "../src/describe/places.ts";

const QA =
  "It's a platform centered around making the impact that place-based communities doing work across agroforestry, solar, waste, and education, more visible, trusted, and transparent to be supported and funded. Our website is greengoods.app, and we work across the globe, so we don't have a specific area, but we are a global-based company. Thank you.";
const ABOUT =
  "It's a platform centered around making the impact that place-based communities doing work across agroforestry, solar, waste, and education, more visible, trusted, and transparent to be supported and funded.";
const build: NonNullable<DeviceDraft["lastBuild"]> = { engine: "keywords", unreadFiles: 0, sourceCharacters: 0, files: [], fallback: false };

/** The four fields a fill of these words gives, and what it says is still missing. */
function fill(said: string) {
  const draft = changeSaid(newDraft(), said);
  const result = fillFields(draft, keywordSuggestion({ ...draft, turns: [] }, saidText(draft)), build);
  return { form: fieldsForm(result.draft), fields: result.fields, missing: result.missing };
}

test("the QA transcript fills the link, Global and a clean About it, and asks only for a name", () => {
  const { form, fields, missing } = fill(QA);
  assert.deepEqual(form, { name: "", where: "Global", about: ABOUT, links: "https://greengoods.app" });
  assert.deepEqual(fields, ["where", "about", "links"]);
  assert.deepEqual(missing, ["name"]);
});

test("the QA transcript with a name said first fills all four fields together", () => {
  // A name said alone as the first sentence is the Name field's, so About it leaves it out.
  assert.deepEqual(fill(`Green Goods. ${QA}`).form, { name: "Green Goods", where: "Global", about: ABOUT, links: "https://greengoods.app" });
  const named = QA.replace("It's a platform", "Green Goods is a platform");
  assert.deepEqual(fill(named).form, {
    name: "Green Goods",
    where: "Global",
    about: ABOUT.replace("It's a platform", "Green Goods is a platform"),
    links: "https://greengoods.app",
  });
});

test("the spoken ways of giving a name still give it", () => {
  for (const said of [
    "This is Green Goods.",
    "this is Green Goods",
    "It's a platform called Green Goods.",
    "a platform called Green Goods",
    "Green Goods is a platform",
    "We are Green Goods.",
    "Our platform is called Green Goods.",
    "Hello everyone, my name is Afo, and this is Green Goods.",
    "so green goods is a platform",
  ])
    assert.equal(fill(said).form.name, "Green Goods", said);
  // A word that only starts the talking is no part of the name.
  for (const said of ["So, Green Goods is a platform.", "Yeah so Green Goods is a platform.", "Okay, this is Green Goods."])
    assert.equal(fill(said).form.name, "Green Goods", said);
  // A name that only starts like one of those words keeps it.
  assert.equal(fill("Well Spring is a community garden.").form.name, "Well Spring");
});

test("a web address without https is taken when the words present it as the initiative's site", () => {
  const cases: [said: string, link: string][] = [
    ["Our website is greengoods.app, and we grow food.", "https://greengoods.app"],
    ["our site is greengoods.app/about.", "https://greengoods.app/about"],
    ["You can find us at www.regen-coop.org.", "https://www.regen-coop.org"],
    ["Visit us at seeds.example.org for more.", "https://seeds.example.org"],
    ["Website: example.org", "https://example.org"],
    ["The web address is Seeds.Example.org", "https://Seeds.Example.org"],
    ["Check us out at example.org/garden!", "https://example.org/garden"],
    // A link with its scheme is still read first, wherever it is.
    ["See https://example.org/a and our site is example.net", "https://example.org/a"],
  ];
  for (const [said, link] of cases) assert.equal(linkIn(said), link, said);
});

test("words that only look like a web address are never taken as one", () => {
  for (const said of [
    // No words that present a site as the initiative's own.
    "We work with greengoods.app and others.",
    "We help farmers apply for grants; they go to gov.uk for forms.",
    "We partner with local schools who visit khanacademy.org every week.",
    "Our partner's website is partner.org, and we don't have one yet.",
    "We visit St.john every summer.",
    "Seeds, tools, e.g. spades, etc. are what we share.",
    "We build it with node.js and deploy it weekly.",
    // A file, an email, a number, a sentence joined without a space, a site still to come.
    "Our website is report.pdf for now.",
    "Our website is index.html.",
    "Our website is readme.md.",
    "Our website is data.yaml.",
    "Our website is St.john.",
    "Our site is info@greengoods.app.",
    "Our website is version 2.5 now.",
    "Our website is great.We also run workshops.",
    "Our website is coming soon.",
    "Our website is greengoods.",
  ])
    assert.equal(linkIn(said), "", said);
});

test("a global scope said inside a sentence is read, and a denial or a wish is not", () => {
  const global = { locations: [], isGlobal: true };
  for (const said of [
    "we work across the globe",
    "We operate globally.",
    "We are a global-based company.",
    "Our work is worldwide.",
    "we support communities all over the world",
    "We work around the world.",
    "We work not only locally but globally.",
    "We don't have a specific area, but we are a global-based company.",
    // The QA sentence itself (14 December 2026).
    "we work across the globe, so we don't have a specific area, but we are a global-based company",
    "Trabalhamos em todo o mundo.",
    "Nós atuamos no mundo todo.",
    "Trabajamos en todo el mundo.",
  ])
    assert.deepEqual(spokenWhere(said), global, said);
  const none = { locations: [], isGlobal: false };
  for (const said of [
    "We are not global yet.",
    "we are not worldwide yet",
    "We don't work globally.",
    "We're local, not global.",
    "We hope to go global one day.",
    "We hope to grow and work globally.",
    "We'd love to work globally.",
    "We operate locally rather than globally.",
    "We stay in one watershed, unlike groups that work globally.",
    "We tackle a problem that is global.",
    "We learn from communities around the world.",
    "Our mission is to address food waste worldwide.",
    "We are part of a network that operates globally.",
    "We are a Brazilian project; não trabalhamos no mundo todo.",
    // "Nos" is "us" here: the drought and the problem are worldwide, not the initiative's work.
    "A seca nos preocupa e existe no mundo todo.",
    "Os visitantes nos procuram, e o problema existe no mundo todo.",
    "we want to grow worldwide",
    "We will be worldwide soon.",
    "We work in the global south.",
    "We have partners around the world.",
    "Global warming hits our farms.",
    "People from all over the world visit.",
  ])
    assert.deepEqual(spokenWhere(said), none, said);
});

test("a worldwide problem said beside a stated name leaves Where empty", () => {
  assert.equal(fill("Somos a Horta Vila Nova. A seca nos preocupa e existe no mundo todo.").form.where, "");
});

test("a stated place stays when a global scope is said beside it", () => {
  assert.equal(fill("We are based in Nairobi, Kenya, and we work worldwide.").form.where, "Nairobi, Kenya");
  assert.equal(fill("we're based in nairobi kenya and we work across the globe").form.where, "Nairobi, Kenya");
  // A list of places is not one place, and not the whole world either.
  assert.equal(fill("we work in kenya and uganda and we want to work worldwide").form.where, "");
});

test("About it leaves out a closing thanks and a sentence that only gives the link, and keeps the rest", () => {
  assert.equal(fill("We run seed swaps in Porto. Our website is seeds.example.org. Thanks so much!").form.about, "We run seed swaps in Porto.");
  // Without full stops, the thanks at the end goes too.
  assert.equal(fill("we run seed swaps for families thank you").form.about, "we run seed swaps for families");
  // A sentence that says more than the link stays whole.
  assert.equal(
    fill("We run seed swaps. Our website is seeds.example.org, where families book swaps.").form.about,
    "We run seed swaps. Our website is seeds.example.org, where families book swaps.",
  );
  // A global sentence stays when Where is not filled with Global: here a place was stated.
  assert.equal(
    fill("We are based in Lisbon. We run seed swaps, and we work worldwide.").form.about,
    "We are based in Lisbon. We run seed swaps, and we work worldwide.",
  );
  // About it is never emptied: words that are only thanks stay.
  assert.equal(fill("Thank you.").form.about, "Thank you.");
});

test("a box of 20,000 characters of near misses is read quickly", () => {
  const started = performance.now();
  assert.equal(saysGlobal("we are not global yet but ".repeat(800).slice(0, 20_000)), false);
  assert.equal(linkIn("our website is visit check out ".repeat(700).slice(0, 20_000)), "");
  assert.ok(performance.now() - started < 1000, "near misses take under a second");
});
