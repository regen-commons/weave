import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { THEMATIC_FIT_RUBRIC } from "../../../dist/matching.mjs";
import { catalogEntries, fundingSearch, opportunityHref, parseBundle } from "../src/funding/catalog.ts";
import { evaluateCatalog } from "../src/funding/engine.ts";
import { compareFit, FIT_FLOORS, fitExplanation, fundingFit } from "../src/funding/fit.ts";
import { projectFrom } from "../src/funding/profile.ts";
import {
  emptyFundingFilters,
  filterFunding,
  fundingOrder,
  readBrowsing,
  writeBrowsing,
} from "../src/funding/select.ts";
import { confirmDraft, EMPTY_INITIATIVE, newDraft, revise } from "../src/describe/contracts.ts";

const read = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../dist/data/${name}.json`, import.meta.url), "utf8"));
const bundle = parseBundle(read("funders"), read("eligibility-rules"), read("program-conditions"));
const entries = catalogEntries(bundle);
const at = new Date("2026-11-05T12:00:00Z");
const project = (description: string) =>
  projectFrom(
    confirmDraft(
      revise(newDraft(), {
        proposal: { ...EMPTY_INITIATIVE, name: "Synthetic forest circle", description, themes: [] },
        proposalVersion: 0,
      }),
    ),
  )!;

test("fit has four levels, each starting at its own floor, and a score the rubric could not give has none", () => {
  const cases: [number | null, string | null][] = [
    [100, "strong"], [60, "strong"], [59, "good"], [40, "good"], [39, "possible"], [20, "possible"],
    [19, "low"], [0, "low"], [null, null], [Number.NaN, null],
  ];
  for (const [score, level] of cases) assert.equal(fundingFit(score), level, String(score));
  assert.deepEqual(FIT_FLOORS, { strong: 60, good: 40, possible: 20, low: 0 });
});

test("with keywords, a level is a count of shared topics: three or more, two, one or none (DL-129)", () => {
  // The rubric's grade for 0, 1, 2, 3, 4, 5 and 6 or more distinct specific shared topics. If the
  // rubric's grades move, the floors must be measured again.
  const grades = THEMATIC_FIT_RUBRIC.sharedTermGrades;
  assert.deepEqual(grades, [0, 30, 50, 65, 75, 80, 85]);
  assert.deepEqual(grades.map(fundingFit), ["low", "possible", "good", "strong", "strong", "strong", "strong"]);
  // A grade capped for want of specific purpose evidence (59) never reads as strong.
  assert.equal(fundingFit(59), "good");
});

test("the fit order puts the strongest first, unassessed fit after, no result last, and keeps priority on a tie", () => {
  const places = [
    { name: "unassessed", place: { score: null, closed: false, priority: 0 } },
    { name: "two topics, later priority", place: { score: 50, closed: false, priority: 7 } },
    { name: "missing", place: undefined },
    { name: "strong", place: { score: 65, closed: false, priority: 9 } },
    { name: "two topics, earlier priority", place: { score: 50, closed: false, priority: 2 } },
    { name: "none", place: { score: 0, closed: false, priority: 1 } },
  ];
  assert.deepEqual(
    [...places].sort((a, b) => compareFit(a.place, b.place)).map(({ name }) => name),
    ["strong", "two topics, earlier priority", "two topics, later priority", "none", "unassessed", "missing"],
  );
});

test("a closed call comes after the others at its level of fit, and never below a weaker level (DL-163)", () => {
  const places = [
    { name: "strong, closed, best score", place: { score: 100, closed: true, priority: 0 } },
    { name: "good, closed", place: { score: 59, closed: true, priority: 1 } },
    { name: "strong, lowest score", place: { score: 60, closed: false, priority: 5 } },
    { name: "possible", place: { score: 39, closed: false, priority: 2 } },
    { name: "strong, closed, lower score", place: { score: 80, closed: true, priority: 3 } },
    { name: "good, lowest score", place: { score: 40, closed: false, priority: 4 } },
  ];
  assert.deepEqual(
    [...places].sort((a, b) => compareFit(a.place, b.place)).map(({ name }) => name),
    ["strong, lowest score", "strong, closed, best score", "strong, closed, lower score", "good, lowest score", "good, closed", "possible"],
  );
});

test("a call moves behind the others at its level on the day after it closes, and not before", () => {
  const description = "Free solar-powered hubs in Nigeria where students get steady power, internet and a place to learn";
  const results = evaluateCatalog(bundle, project(description), at);
  const placeOn = (id: string, now: Date) =>
    filterFunding(entries, { ...emptyFundingFilters, sort: "fit" }, results, now).findIndex((entry) => entry.id === id);
  const score = new Map(results.map((result) => [result.documentId, result.thematicFit.score]));
  // The strongest fit that states a closing day still to come, and the day it closes.
  const [call] = filterFunding(entries, { ...emptyFundingFilters, sort: "fit" }, results, at)
    .filter(({ program }) => program?.application.route === "open" && program.application.closesOn && !program.application.deadlineInstant);
  const day = call!.program!.application.closesOn!;
  assert.equal(fundingFit(score.get(call!.id)!), "strong");
  const lastDay = placeOn(call!.id, new Date(`${day}T23:00:00Z`));
  const dayAfter = placeOn(call!.id, new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000));
  assert.ok(dayAfter > lastDay, `place ${lastDay} on its last day, ${dayAfter} the day after`);
});

test("Funding ordered by fit runs from the strongest level of fit to the weakest for the initiative compared", () => {
  const description =
    "Regenerative agriculture and agroecology training for smallholder farmers, soil health, seed saving and food sovereignty";
  const results = evaluateCatalog(bundle, project(description), at);
  const byId = new Map(results.map((result, priority) => [result.documentId, { result, priority }]));
  const listed = filterFunding(entries, { ...emptyFundingFilters, sort: "fit" }, results, at);
  assert.equal(listed.length, entries.length, "ordering hides nothing");
  const order = ["strong", "good", "possible", "low", null];
  const signs = listed.map((entry) => {
    const { result } = byId.get(entry.id)!;
    return { level: order.indexOf(fundingFit(result.thematicFit.score)), closed: result.access === "closed", score: result.thematicFit.score ?? -1 };
  });
  for (let i = 1; i < signs.length; i++) {
    const before = signs[i - 1]!, after = signs[i]!;
    assert.ok(before.level <= after.level, `card ${i} is at a stronger level than the one before`);
    if (before.level !== after.level) continue;
    assert.ok(!before.closed || after.closed, `card ${i} is not closed and comes after a closed call at its level`);
    if (before.closed === after.closed) assert.ok(before.score >= after.score, `card ${i} is a stronger fit than the one before`);
  }
  assert.ok(signs.some(({ level, closed }) => level === 0 && closed), "the sample holds a strong fit that has closed");
  const levels = new Set(listed.map((entry) => fundingFit(byId.get(entry.id)!.result.thematicFit.score)));
  assert.ok(levels.has("strong") && levels.has("good") && levels.has("possible") && levels.has("low"), "the sample reaches every level");
  // Within one score, research priority keeps its order, among closed calls and among the rest.
  for (let i = 1; i < listed.length; i++) {
    const before = byId.get(listed[i - 1]!.id)!, after = byId.get(listed[i]!.id)!;
    if (before.result.thematicFit.score === after.result.thematicFit.score && (before.result.access === "closed") === (after.result.access === "closed"))
      assert.ok(before.priority < after.priority);
  }
  // Filters still narrow an ordered list, and keep its order.
  const grants = filterFunding(entries, { ...emptyFundingFilters, sort: "fit", kind: ["grant"] }, results, at);
  assert.deepEqual(grants.map((entry) => entry.id), listed.filter((entry) => entry.program?.instrument === "grant").map((entry) => entry.id));
});

test("without an initiative compared, Funding is never ordered by fit", () => {
  assert.equal(fundingOrder("", true), "fit", "fit is the list's own order while an initiative is compared");
  assert.equal(fundingOrder("", false), "closing");
  assert.equal(fundingOrder("fit", false), "closing", "an address asking for fit while browsing gets the closing order");
  assert.equal(fundingOrder("name", true), "name");
  assert.equal(fundingOrder("recent", false), "recent");
  // With no results there is no fit to order by, whatever the filters say.
  const unranked = filterFunding(entries, { ...emptyFundingFilters, sort: "fit" }, null, at);
  const byName = filterFunding(entries, { ...emptyFundingFilters, sort: "name" }, null, at);
  assert.deepEqual(unranked.map((entry) => entry.id), byName.map((entry) => entry.id));
});

test("a fit line names the fields and places it rests on, says where it was worked out and that it is not eligibility", () => {
  const shared = fitExplanation({
    thematicFit: { score: 60, band: "relevant", label: "Relevant themes", evidenceTerms: ["energy access", "Nigeria"] },
  });
  assert.equal(shared, "In common: energy access, Nigeria. Worked out on this device from what your card and the program each describe. Fit is not eligibility.");
  const none = fitExplanation({ thematicFit: { score: 0, band: "limited", label: "Limited thematic overlap", evidenceTerms: [] } });
  assert.match(none, /^No field of work or place in common with your card\./u);
  assert.match(none, /Fit is not eligibility\.$/u);
});

test("browsing with no initiative is kept in the address, to a fund and back, and Clear Filters does not touch it", () => {
  const params = new URLSearchParams("q=river&sort=closing");
  writeBrowsing(true, params);
  assert.equal(params.toString(), "q=river&sort=closing&initiative=none");
  assert.ok(readBrowsing(params.toString()));
  assert.equal(readBrowsing("initiative=other"), false, "only the one word means browsing");
  assert.equal(fundingSearch(`?${params}`).get("initiative"), "none", "the way back keeps it");
  assert.match(opportunityHref(entries[0]!, `?${params}`), /initiative=none/u, "and so does the fund it opens");
  assert.equal(fundingSearch("?q=river").get("initiative"), null);
  writeBrowsing(false, params);
  assert.equal(params.toString(), "q=river&sort=closing");
  assert.ok(!("initiative" in emptyFundingFilters), "it is not a filter");
});
