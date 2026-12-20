import assert from "node:assert/strict";
import { test } from "node:test";
import { foundedYear, ownWords, wordsLanguage, workCredits, workDates, workSpan, workWords } from "../src/partners/public-initiative.ts";

const listed = ["Neighbours grow food together."];

test("the full text keeps its order, and a run of items reads as one list", () => {
  const { full } = ownWords({ description: listed, about: [
    { kind: "heading", text: "What we grow" }, { kind: "item", text: "Apples" }, { kind: "item", text: "Pears" },
    { kind: "paragraph", text: "And more." }, { kind: "item", text: "Plums" },
  ] }, listed);
  assert.deepEqual(full, [
    { kind: "heading", text: "What we grow" }, { kind: "list", items: ["Apples", "Pears"] },
    { kind: "paragraph", text: "And more." }, { kind: "list", items: ["Plums"] },
  ]);
});

test("the page's opening stays the same when the full text arrives, so nothing moves", () => {
  const about = [{ kind: "paragraph" as const, text: "Neighbours grow food together. We started in 2019." }];
  const before = ownWords(undefined, listed).passages[0];
  assert.equal(ownWords({ description: [] }, listed).passages[0], before);
  assert.equal(ownWords({ description: listed, about }, listed).passages[0], before);
});

test("without the full text the page keeps every passage the list holds", () => {
  const passages = ["One.", "Two."];
  assert.deepEqual(ownWords({ description: passages }, listed), { passages, full: [] });
  assert.deepEqual(ownWords(undefined, listed), { passages: listed, full: [] });
});

test("Read more is offered only where the full text says more than the opening", () => {
  assert.deepEqual(ownWords({ description: listed, about: [{ kind: "paragraph", text: listed[0]! }] }, listed),
    { passages: listed, full: [] });
  // The index can hold no passage at all, such as when every sentence had a link: the full text then opens the page.
  const { passages, full } = ownWords({ description: [], about: [{ kind: "heading", text: "Us" }, { kind: "paragraph", text: "We plant." }] }, []);
  assert.deepEqual(passages, ["We plant."]);
  assert.equal(full.length, 2);
});

test("the work's dates read as plain sentences", () => {
  const now = Date.parse("2026-12-18T00:00:00Z"), start = "2025-03-01T00:00:00.000Z";
  assert.equal(workDates({ startDate: start }, now), "The work started in March 2025.");
  assert.equal(workDates({ startDate: "2027-01-01T00:00:00.000Z" }, now), "The work starts in January 2027.");
  assert.equal(workDates({ startDate: start, endDate: "2026-06-30T00:00:00.000Z" }, now), "The work ran from March 2025 to June 2026.");
  assert.equal(workDates({ startDate: start, endDate: "2027-06-30T00:00:00.000Z" }, now), "The work runs from March 2025 to June 2027.");
  assert.equal(workDates({ startDate: "2026-06-01T00:00:00.000Z", endDate: "2026-06-30T00:00:00.000Z" }, now), "The work ran in June 2026.", "one month is named once");
  assert.equal(workDates({ startDate: "2027-06-01T00:00:00.000Z", endDate: "2027-06-30T00:00:00.000Z" }, now), "The work runs in June 2027.");
  assert.equal(workDates({ endDate: "2027-06-30T00:00:00.000Z" }, now), "The work runs until June 2027.");
  assert.equal(workDates({ endDate: "2026-06-30T00:00:00.000Z" }, now), "The work ended in June 2026.");
  assert.equal(workDates({ title: "No dates" }, now), null);
  assert.equal(workDates(undefined, now), null);
});

test("the words carry a language only when their record names exactly one", () => {
  assert.equal(wordsLanguage(["pt-BR"]), "pt-BR");
  assert.equal(wordsLanguage(["en", "es"]), undefined);
  assert.equal(wordsLanguage(undefined), undefined);
});

test("the facts line says when the work runs in a few words", () => {
  const now = Date.parse("2026-12-18T00:00:00.000Z");
  assert.equal(workSpan({ startDate: "2025-03-01T00:00:00.000Z" }, now), "Since March 2025");
  assert.equal(workSpan({ startDate: "2027-02-01T00:00:00.000Z" }, now), "Starts in February 2027");
  assert.equal(workSpan({ startDate: "2025-03-01T00:00:00.000Z", endDate: "2026-06-01T00:00:00.000Z" }, now), "March 2025 to June 2026");
  assert.equal(workSpan({ startDate: "2026-12-01T00:00:00.000Z", endDate: "2026-12-20T00:00:00.000Z" }, now), "December 2026");
  assert.equal(workSpan({ startDate: "2025-12-01T00:00:00.000Z", endDate: "2026-12-20T00:00:00.000Z" }, now), "December 2025 to December 2026");
  assert.equal(workSpan({ endDate: "2026-06-01T00:00:00.000Z" }, now), "Ended in June 2026");
  assert.equal(workSpan({ endDate: "2027-06-01T00:00:00.000Z" }, now), "Until June 2027");
  assert.equal(workSpan({ title: "Saturday sessions" }, now), null);
  assert.equal(workSpan(undefined, now), null);
  assert.equal(foundedYear("2019-04-01T00:00:00.000Z"), 2019);
});

test("a piece of work opens with its summary and keeps its long description for reading on", () => {
  assert.deepEqual(workWords({ summary: "We swap seeds." }), { passages: ["We swap seeds."], full: [] });
  assert.deepEqual(workWords({}), { passages: [], full: [] });
  assert.deepEqual(workWords({ about: [{ kind: "paragraph", text: "We plant trees." }] }), { passages: ["We plant trees."], full: [] },
    "Read more is not offered where it would show the same words");
  const about = [{ kind: "heading" as const, text: "How it runs" }, { kind: "item" as const, text: "Bring seed" }, { kind: "item" as const, text: "Take seed" }];
  assert.deepEqual(workWords({ summary: "We swap seeds.", about }), {
    passages: ["We swap seeds."],
    full: [{ kind: "paragraph", text: "We swap seeds." }, { kind: "heading", text: "How it runs" }, { kind: "list", items: ["Bring seed", "Take seed"] }],
  });
  assert.deepEqual(workWords({ about }).passages, ["Bring seed"], "with no summary, its first words open it, never a heading");
});

test("contributors and rights read as small print, and nothing is said where the record gives neither", () => {
  assert.deepEqual(workCredits({}), []);
  assert.deepEqual(workCredits({ contributors: [{ name: "Ana Souza", role: "Coordination" }, { name: "River group" }, { name: "Field volunteers" }], rights: "Public Display of Contributions" }),
    ["Contributors, as the project lists them: Ana Souza (Coordination), River group and Field volunteers.", "Rights: Public Display of Contributions."]);
  assert.deepEqual(workCredits({ contributors: [{ name: "Ana Souza" }] }), ["Contributors, as the project lists them: Ana Souza."]);
});
