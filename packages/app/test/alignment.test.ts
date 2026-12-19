import assert from "node:assert/strict";
import test from "node:test";
import type { PublicSupportListing } from "@weave/api/public-initiative-contract";
import { CAPITALS, kindsOnOneLine } from "../src/capitals.ts";
import { alignedFirst, alignments } from "../src/partners/alignment.ts";
import type { ProjectSuggestion } from "../src/partners/certified-suggestions.ts";

const listing = (key: string, title: string, description: string | null = null): PublicSupportListing => ({
  uri: `at://did:plc:garden/com.regencommons.weave.supportListing/${key}`, cid: "b", title, description,
  capitalForms: ["living"], createdAt: "2026-11-12T00:00:00.000Z", updatedAt: null, expiresAt: null,
});
const fit = (kind: "need" | "offer", entryId: string, title: string, evidence: object, evidenceKind: string) => ({
  query: { kind, entryId, value: { title } }, match: { evidence, evidenceKind, reciprocal: false, reasons: [], unknowns: [] },
});
const suggestion = (...fits: object[]) => ({ fits }) as unknown as ProjectSuggestion;
const LONG = "Native mangrove and reed seedlings for two hectares of riverbank, grown from local seed and ready to plant out before the March rains begin";

test("each exchange names both sides, whole and in plain words", () => {
  const need = listing("a", LONG, `${LONG}, soon`), offer = listing("b", "A covered yard");
  const [first, second] = alignments(suggestion(
    fit("offer", "1", "Four thousand seedlings", { type: "listing", uri: need.uri }, "confirmed_need"),
    fit("need", "2", "Somewhere to meet", { type: "listing", uri: offer.uri }, "confirmed_offer"),
  ), { needs: [need], offers: [offer] });
  assert.deepEqual([first!.theirLead, first!.theirs, first!.yourLead, first!.yours, first!.listing?.uri],
    ["They need", `${LONG}, soon`, "You offer", "Four thousand seedlings", need.uri]);
  assert.deepEqual([second!.theirLead, second!.theirs, second!.yourLead], ["They offer", "A covered yard", "You need"]);
});

test("a listing withdrawn since is left out, and a fit on a project's own words never claims a listing", () => {
  const gone = alignments(suggestion(fit("offer", "1", "Seedlings", { type: "listing", uri: "at://gone" }, "confirmed_need")), { needs: [], offers: [] });
  assert.deepEqual(gone, []);
  const [words] = alignments(suggestion(fit("need", "2", "Mapping", { type: "public", passage: " We teach mapping. " }, "inferred_capability")), { needs: [], offers: [] });
  assert.equal(words!.listing, undefined);
  assert.equal(words!.theirs, "We teach mapping.");
  assert.notEqual(words!.theirLead, "They offer");
  assert.deepEqual(alignments(null, { needs: [], offers: [] }), []);
});

test("what aligns comes first, and each group keeps its order", () => {
  const all = ["a", "b", "c", "d"].map((key) => listing(key, key));
  assert.deepEqual(alignedFirst(all, new Set([all[2]!.uri, all[3]!.uri])).map(({ title }) => title), ["c", "d", "a", "b"]);
});

test("a card names kinds of support while they fit its line, and never drops one unsaid", () => {
  const kinds = (...keys: string[]) => kindsOnOneLine(CAPITALS.filter(({ key }) => keys.includes(key)));
  assert.deepEqual(kinds("experiential").shown.map(({ named }) => named), [true]);
  assert.deepEqual(kinds("material", "social").shown.map(({ named }) => named), [true, true]);
  assert.deepEqual(kinds("intellectual", "experiential").shown.map(({ named }) => named), [true, false]);
  for (let count = 0; count <= CAPITALS.length; count++) {
    const { shown, rest } = kindsOnOneLine(CAPITALS.slice(0, count));
    assert.equal(shown.length + rest.length, count);
    assert.ok(shown.length <= 7, "tiles stay on the line");
    assert.equal(rest.length === 1, false, "the count stands for more than the tile it would replace");
  }
});
