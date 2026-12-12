import assert from "node:assert/strict";
import test from "node:test";
import { USAGE_ROUTES } from "@weave/api/usage-contract";
import { ROUTES } from "../src/routes.ts";
import { renewVisit, usageFrames, usageRoute } from "../src/usage.ts";

const origin = "https://weave.example";
const visitId = "d6b05316-22a9-4f55-aa1d-26898d3fc4bf";

test("the usage contract knows every page the app has, and nothing else but not-found", () => {
  assert.deepEqual(new Set(USAGE_ROUTES), new Set([...ROUTES.map((route) => route.name), "not-found"]));
});

test("a report names the page, never its address or record", () => {
  assert.equal(usageRoute("/funding/local-nlnet"), "opportunity");
  assert.equal(usageRoute("/initiatives/some-private-slug"), "initiative-detail");
  assert.equal(usageRoute("/start/needs/"), "needs");
  assert.equal(usageRoute("/no-such-page"), "not-found");
});

test("a visit keeps its ID while active and starts again after 30 quiet minutes", () => {
  const now = 1_000_000;
  const fresh = renewVisit(null, now, () => visitId);
  assert.deepEqual(fresh, { id: visitId, lastEventAt: 0, expiresAt: now + 30 * 60_000 });
  const stored = JSON.stringify({ ...fresh, lastEventAt: now });
  const later = renewVisit(stored, now + 29 * 60_000, () => "unused");
  assert.equal(later.id, visitId);
  assert.equal(later.expiresAt, now + 59 * 60_000);
  assert.notEqual(renewVisit(stored, now + 31 * 60_000, () => "new-id").id, visitId);
  assert.equal(renewVisit("{not json", now, () => "new-id").id, "new-id");
  assert.equal(renewVisit(JSON.stringify({ id: "someone@example.org", expiresAt: now + 1, lastEventAt: 0 }), now, () => "new-id").id, "new-id");
});

test("errors keep only Weave's own frames, as file, line, column and function name", () => {
  const chrome = [
    "TypeError: Cannot read properties of undefined (reading 'private words')",
    `    at qe (${origin}/assets/index-B3x9.js:1:4821)`,
    `    at async Object.load (${origin}/assets/Funding-Ab12.js:3:77)`,
    `    at ${origin}/assets/index-B3x9.js:1:900`,
    "    at chrome-extension://abc/content.js:9:9",
    `    at x (${origin}/other/place.js:1:1)`,
    `    at y (${origin}/assets/index.js?q=private:1:1)`,
  ].join("\n");
  assert.deepEqual(usageFrames(chrome, origin), [
    ["index-B3x9.js", 1, 4821, "qe"],
    ["Funding-Ab12.js", 3, 77, "Object.load"],
    ["index-B3x9.js", 1, 900, ""],
  ]);
  const firefox = `qe@${origin}/assets/index-B3x9.js:1:4821\n@${origin}/assets/index-B3x9.js:1:900\nmoz@https://other.example/a.js:1:1`;
  assert.deepEqual(usageFrames(firefox, origin), [["index-B3x9.js", 1, 4821, "qe"], ["index-B3x9.js", 1, 900, ""]]);
  assert.deepEqual(usageFrames(undefined, origin), []);
  const many = Array.from({ length: 20 }, (_, i) => `    at f${i} (${origin}/assets/index.js:1:${i + 1})`).join("\n");
  assert.equal(usageFrames(many, origin).length, 10);
});
