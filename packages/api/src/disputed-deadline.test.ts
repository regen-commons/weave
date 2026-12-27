import assert from "node:assert/strict";
import test from "node:test";
import { createAgentTools } from "./agent-tools.ts";
import { fundCatalog, fundScreening } from "./fund-catalog-files.ts";
import { catalogFunds } from "./pulse-compose.ts";

// The shipped catalog, as assistants and the pulse email read it.
const ORIGIN = "https://weave.example";
const unused = () => Promise.reject(Error("projects_unused"));
const toolsAt = (now: string) => createAgentTools({ catalog: fundCatalog, screening: fundScreening, publicProjects: unused,
  findPublicProject: unused, origin: ORIGIN, now: () => new Date(now) });
type Dispute = { date: string; sourceUrl?: string; checkedOn: string; statement: string };
type Listed = { id: string; access: { state: string; label: string }; deadline: string | null; disputedDeadlines?: Dispute[]; timing?: string };
const DAYS = ["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-31", "2027-01-01", "2027-01-06", "2027-01-07", "2027-01-17", "2027-01-18"];
const CAAR = "local-dfat-australia::caar-grants-2026-27";
const KCJF = "local-kenya-catalytic-jobs-fund::kcjf-26-001";

test("search_funds gives a disputed call no deadline and matches it to no deadline filter", async () => {
  for (const day of DAYS) {
    const tools = toolsAt(`${day}T12:00:00Z`);
    const search = async (args: object) => ((await tools({ name: "search_funds", arguments: { query: "Kenya Catalytic Jobs", region: null, sector: null, access: null,
      deadlineBefore: null, sort: "recommended", limit: 24, offset: 0, ...args } })) as { funds: Listed[] }).funds;
    const [kenya] = await search({});
    assert.equal(kenya!.id, "local-kenya-catalytic-jobs-fund");
    assert.deepEqual([kenya!.deadline, kenya!.access.state], [null, "unconfirmed"], day);
    assert.deepEqual(kenya!.disputedDeadlines!.map(({ date }) => date).sort(), ["2026-12-18", "2026-12-31"]);
    assert.ok(kenya!.disputedDeadlines!.every(({ sourceUrl, checkedOn, statement }) => sourceUrl && checkedOn && statement));
    assert.deepEqual(await search({ deadlineBefore: "2027-03-01" }), []);
    assert.deepEqual(await search({ access: "available" }), []);
    assert.deepEqual(await search({ access: "future" }), []);
  }
});
test("get_fund keeps both dates as sourced candidates and states neither as the deadline", async () => {
  const { fund } = (await toolsAt("2027-01-02T12:00:00Z")({ name: "get_fund", arguments: { fundId: "local-dfat-australia", programId: "caar-grants-2026-27" } })) as
    { fund: { programs: { application: { route: string; url: string; closesOn: string | null; deadlineInstant: string | null; deadlineCandidates: { date: string; url: string }[] } }[] } };
  const { application } = fund.programs[0]!;
  assert.deepEqual([application.route, application.closesOn, application.deadlineInstant], ["unconfirmed", null, null]);
  assert.equal(application.url, "https://dfat.smartygrants.com.au/caar2026-27");
  assert.deepEqual(application.deadlineCandidates.map(({ date }) => date).sort(), ["2027-01-06", "2027-01-17"]);
  assert.ok(application.deadlineCandidates.every(({ url }) => url.startsWith("https://")));
});
const find = async (now: string, description: string, workCountries: string[]) => ((await toolsAt(now)({ name: "find_funds_for_initiative",
  arguments: { description, themes: [], workCountries, benefitCountries: [], applicantBaseCountry: "", registrationCountry: "", applicantType: "unknown", limit: 25 } })) as { programs: Listed[] }).programs;
const SUBJECTS: [string, string, string[], string[]][] = [
  [CAAR, "Clean energy transition, climate adaptation, social cohesion and good governance with Australian partners.", ["AU"], ["2027-01-06", "2027-01-17"]],
  [KCJF, "Catalytic jobs for young people and women in Kenya, with artificial intelligence, women in science and digital employment.", ["KE"], ["2026-12-18", "2026-12-31"]],
];
test("find_funds_for_initiative states no deadline for a disputed call, not even its sibling program's", async () => {
  for (const [id, description, countries, dates] of SUBJECTS) for (const day of DAYS) {
    const listed = (await find(`${day}T12:00:00Z`, description, countries)).find((program) => program.id === id) ?? assert.fail(`${id} was not found`);
    assert.deepEqual([listed.deadline, listed.access.state], [null, "unconfirmed"], `${id} on ${day}`);
    assert.deepEqual(listed.disputedDeadlines!.map(({ date }) => date).sort(), dates);
  }
});
test("the pulse email never says a disputed call closes on a day", async () => {
  const funds = await catalogFunds(ORIGIN)(SUBJECTS[1]![1], []);
  const kenya = funds.filter(({ fund }) => /Kenya Catalytic/u.test(fund));
  assert.ok(kenya.length > 0);
  assert.ok(kenya.every(({ deadline }) => deadline === null));
});
