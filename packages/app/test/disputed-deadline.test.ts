import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { programFund } from "../../../dist/matching.mjs";
import { catalogEntries, parseBundle } from "../src/funding/catalog.ts";
import { disputedSentence, timeToClose } from "../src/funding/deadline.ts";
import { entryFund, fundingOverview } from "../src/funding/entry-fund.ts";
import { exportedFund, fundLines } from "../src/funding/export.ts";
import { firstFundsFile } from "../src/funding/first-funds.ts";
import { emptyFundingFilters, filterFunding } from "../src/funding/select.ts";
import { fundingPreviews } from "../src/home.ts";
import { fundItemOf } from "../src/shortlist/items.ts";
import { fundRows } from "../src/shortlist/rows.ts";

const read = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../dist/data/${name}.json`, import.meta.url), "utf8"));
const bundle = parseBundle(read("funders"), read("eligibility-rules"), read("program-conditions"));
const entries = catalogEntries(bundle);
const entryOf = (id: string) => entries.find((entry) => entry.id === id) ?? assert.fail(id);
const caar = entryOf("local-dfat-australia::caar-grants-2026-27");
const kcjf = entryOf("local-kenya-catalytic-jobs-fund::kcjf-26-001");
const disputed = [
  { entry: caar, dates: ["2027-01-06", "2027-01-17"] },
  { entry: kcjf, dates: ["2026-12-18", "2026-12-31"] },
];
const dated = entryOf("local-fundacao-cultural-lages::lages-cultura-viva-tcc-006-2026");
const exact = entryOf("local-climate-curve::keeling-curve-prize");
const days = ["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-31", "2027-01-01", "2027-01-06", "2027-01-07", "2027-01-17", "2027-01-18"];
const moments = days.flatMap((day) => [new Date(`${day}T00:00:00Z`), new Date(`${day}T23:59:59Z`)]);

test("a disputed closing date is never counted, filtered or sorted as a deadline", () => {
  for (const now of moments) {
    const soon = filterFunding(entries, { ...emptyFundingFilters, closing: "90" }, null, now);
    const available = filterFunding(entries, { ...emptyFundingFilters, access: ["open"] }, null, now);
    const { upcoming } = fundingPreviews(entries, now);
    for (const { entry } of disputed) {
      const at = `${entry.id} at ${now.toISOString()}`;
      assert.ok(Number.isNaN(timeToClose(entry, now)), at);
      assert.ok(!soon.includes(entry) && !available.includes(entry) && !upcoming.includes(entry), at);
    }
  }
  const now = new Date("2026-12-26T12:00:00Z");
  const order = filterFunding([caar, kcjf, dated, exact], { ...emptyFundingFilters, sort: "closing" }, null, now);
  assert.deepEqual(order.slice(0, 2), [dated, exact], "confirmed dates come first");
  // The build's own closing times, which Home counts, leave both out.
  const without = { ...bundle, catalog: { ...bundle.catalog, funds: bundle.catalog.funds.map((fund) => ({
    ...fund, enrichment: { ...fund.enrichment, programs: fund.enrichment.programs.filter((p) => p !== caar.program && p !== kcjf.program) },
  })) } };
  assert.deepEqual(firstFundsFile(bundle, now).closings, firstFundsFile(without, now).closings);
});
test("the shortlist, the opportunity and the export say the date is disputed and name no single one", () => {
  for (const { entry, dates } of disputed)
    for (const now of moments) {
      const [row] = fundRows([fundItemOf(entry, now)], entries, now);
      assert.deepEqual([row!.when, row!.soon], ["Sources disagree on the closing date.", false]);
      const exported = exportedFund(entry, undefined, now);
      assert.equal(exported.closes, `Unconfirmed: ${dates[0]} or ${dates[1]}`);
      assert.equal(exported.howToApply, "Intake unconfirmed");
      const line = fundLines(exported, now.toISOString().slice(0, 10)).find(({ text }) => text.startsWith("Intake unconfirmed."))!.text;
      assert.match(line, /Closing date unconfirmed: official sources give \d+ \w+ \d{4} and \d+ \w+ \d{4}\.$/u);
    }
  for (const { entry } of disputed) {
    const fund = entryFund(entry.fund, entry.program);
    assert.equal(fundingOverview(fund, entry.program, null).lead.deadline, "Sources disagree on the deadline");
    assert.deepEqual(fund.deadlineCandidates, (programFund(entry.fund, entry.program) as typeof fund).deadlineCandidates);
  }
});
test("the opportunity names both dates and asks the reader to confirm", () => {
  assert.equal(disputedSentence(entryFund(caar.fund, caar.program)),
    "Unconfirmed. Official sources give 6 January 2027 and 17 January 2027. Ask the funder which applies.");
  assert.equal(disputedSentence(entryFund(kcjf.fund, kcjf.program)),
    "Unconfirmed. Official sources give 18 December 2026 and 31 December 2026. Ask the funder which applies.");
});
test("a program beside a disputed one keeps its own confirmed deadline", () => {
  const now = new Date("2027-01-10T12:00:00Z");
  const sibling = entryOf("local-dfat-australia::aicctp-round-6");
  assert.equal(exportedFund(sibling, undefined, now).closes, "2027-01-27");
  assert.equal(fundRows([fundItemOf(sibling, now)], entries, now)[0]!.when, "Closes in 17 days.");
  assert.equal(entryFund(kcjf.fund, dated.program).deadlineCandidates, undefined, "one program's dispute never reaches another");
});
test("confirmed deadlines keep their countdown, filter and export", () => {
  const now = new Date("2027-01-05T12:00:00Z");
  assert.equal(fundRows([fundItemOf(dated, now)], entries, now)[0]!.when, "Closes in 3 days.");
  assert.equal(exportedFund(dated, undefined, now).closes, "2027-01-08");
  const soon = filterFunding(entries, { ...emptyFundingFilters, closing: "30" }, null, now);
  assert.ok(soon.includes(dated) && soon.includes(exact));
});
