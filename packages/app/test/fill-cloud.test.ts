// Cloud fill is one more engine after the keyword rules. It sends the words once, with its own
// agreement and no cookies, reads the answer as data, counts the words that left for the AI
// ledger, and on any failure leaves the keyword card. Nothing selects it yet.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_FILL, FILL_CAPITALS, FILL_LENSES } from "@weave/api/fill-contract";
import { CLOUD_SPEECH } from "@weave/api/transcribe-contract";
import { CAPITALS } from "../src/capitals.ts";
import { DeviceDraftSchema, LensSchema, RunSchema, newDraft, type Initiative } from "../src/describe/contracts.ts";
import { changeSaid } from "../src/describe/fill.ts";
import { CLOUD_FILL_MODEL, CloudFillProblem, cloudAsks, cloudFillEngine, fetchFillStatus, sendFill } from "../src/describe/fill-cloud.ts";
import { countWords, keywordSuggestion } from "../src/describe/keywords.ts";
import { StructureCancelled, deviceEngines, ledgerRows, structureEngines, structureWords, type StructureEngine } from "../src/describe/structure.ts";

const SAID = "We are Orchard Learning Circle, based in Lisbon. Families restore an old orchard together. See orchard-circle.org.";
const WORDS = countWords(SAID);
const draft = () => changeSaid(newDraft(), SAID);
const never = new AbortController().signal;

/** The keyword rules, as a page runs them, with the places they find chosen by the test. */
function keywords(locations?: string[]) {
  return async (source: ReturnType<typeof draft>) => {
    const suggestion = keywordSuggestion(source, SAID);
    return { text: SAID, unreadFiles: 0, files: [], words: WORDS, suggestion: locations ? { ...suggestion, locations } : suggestion };
  };
}

const ANSWER = {
  mode: "describe",
  name: "Orchard Learning Circle",
  description: "Families restore an old orchard together in Lisbon.",
  places: ["Lisbon"],
  isGlobal: false,
  links: ["https://orchard-circle.org"],
  lenses: ["place_based", "learning"],
};

/** A stand-in for Weave's own server that records each request and answers as told. */
function server(answer: () => Response | Promise<Response> = () => Response.json(ANSWER)) {
  const requests: { url: string; init: RequestInit }[] = [];
  const send = (async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init: init ?? {} });
    return answer();
  }) as typeof fetch;
  return { send, requests };
}

test("the words go once to Weave's own fill route, with the fill agreement and no cookies", async () => {
  const { send, requests } = server();
  const engine = cloudFillEngine({ send, language: "en-GB" });
  let sent = 0;
  const base: Initiative = { ...keywordSuggestion(draft(), SAID), themes: ["orchards"], stage: "sprout" };
  const result = await engine.refine(SAID, never, { base, sent: (words) => (sent += words) });
  assert.equal(requests.length, 1);
  const [{ url, init }] = requests as [{ url: string; init: RequestInit }];
  assert.equal(url, CLOUD_FILL.path);
  assert.equal(init.method, "POST");
  assert.equal(init.credentials, "omit");
  const headers = new Headers(init.headers);
  assert.equal(headers.get(CLOUD_FILL.agreementHeader), CLOUD_FILL.agreement);
  assert.equal(headers.get(CLOUD_SPEECH.agreementHeader), null, "cloud speech's agreement is never sent for fill");
  assert.equal(headers.get("content-type"), "application/json");
  assert.deepEqual(JSON.parse(String(init.body)), { mode: "describe", text: SAID, language: "en-GB" });
  assert.equal(sent, WORDS, "the engine reports every word that left");
  assert.equal(result.name, "Orchard Learning Circle");
  assert.equal(result.description, ANSWER.description);
  assert.deepEqual(result.locations, ["Lisbon"]);
  assert.deepEqual(result.links, ["https://orchard-circle.org"]);
  assert.deepEqual(result.lenses, ["place_based", "learning"]);
  assert.deepEqual([result.themes, result.stage], [["orchards"], "sprout"], "fields it does not propose keep the keyword card's");
  assert.equal(engine.model, CLOUD_FILL_MODEL);
  assert.ok(CLOUD_FILL_MODEL.length <= 80, "the ledger's model field holds it");
});

test("a fill through cloud fill records its words in the ledger, and the keyword row records none", async () => {
  const { send } = server();
  const result = await structureWords(draft(), never, { keywords: keywords([]), engines: [cloudFillEngine({ send })] });
  assert.equal(result.lastBuild.engine, "cloud");
  assert.equal(result.lastBuild.fallback, false);
  assert.deepEqual(result.suggestion.locations, ["Lisbon"], "a place the server checked is used where the rules found none");
  const rows = ledgerRows("initiative", result.attempts, result.words);
  assert.deepEqual(rows.map((row) => [row.engine, row.status, row.words, row.cloudWords, row.model]), [
    ["keywords", "complete", WORDS, 0, "Keyword draft"],
    ["cloud", "complete", WORDS, WORDS, CLOUD_FILL_MODEL],
  ]);
  for (const row of rows) RunSchema.parse(row);
  // The keyword rules' places stand where they found any.
  const kept = await structureWords(draft(), never, { keywords: keywords(["Lisboa"]), engines: [cloudFillEngine({ send })] });
  assert.deepEqual(kept.suggestion.locations, ["Lisboa"]);
});

test("each way a fill can fail leaves the keyword card, and counts only the words that left", async () => {
  const failures: [string, typeof fetch, boolean][] = [
    ["off", server(() => Response.json({ error: "fill_unavailable" }, { status: 503 })).send, true],
    ["the caller's limit", server(() => Response.json({ error: "fill_caller_limited" }, { status: 429, headers: { "Retry-After": "60" } })).send, true],
    ["the day's limit", server(() => Response.json({ error: "fill_limit_reached" }, { status: 429 })).send, true],
    ["no agreement", server(() => Response.json({ error: "agreement_required" }, { status: 403 })).send, true],
    ["a provider failure", server(() => Response.json({ error: "fill_failed" }, { status: 502 })).send, true],
    ["an error page", server(() => new Response("<html>Bad gateway</html>", { status: 502 })).send, true],
    ["a malformed answer", server(() => new Response("{not json", { status: 200 })).send, true],
    ["an answer that breaks the contract", server(() => Response.json({ ...ANSWER, links: ["javascript:alert(1)"] })).send, true],
    ["an answer of the other mode", server(() => Response.json({ mode: "asks", items: [], heard: 0 })).send, true],
    ["the network", (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch, true],
  ];
  const plain = await structureWords(draft(), never, { keywords: keywords() });
  for (const [name, send, left] of failures) {
    const result = await structureWords(draft(), never, { keywords: keywords(), engines: [cloudFillEngine({ send })] });
    assert.deepEqual(result.suggestion, plain.suggestion, name);
    assert.equal(result.lastBuild.engine, "keywords", name);
    assert.equal(result.lastBuild.fallback, true, name);
    const rows = ledgerRows("initiative", result.attempts, result.words);
    assert.deepEqual(rows.map((row) => [row.engine, row.status, row.cloudWords]), [["keywords", "complete", 0], ["cloud", "failed", left ? WORDS : 0]], name);
  }
});

test("the server's own failure code reaches the page, with its retry time", async () => {
  const before = Date.now();
  await assert.rejects(
    sendFill({ mode: "describe", text: SAID, language: null }, never, {
      send: server(() => Response.json({ error: "fill_caller_limited" }, { status: 429, headers: { "Retry-After": "60" } })).send,
    }),
    (error: unknown) => error instanceof CloudFillProblem && error.code === "fill_caller_limited" && (error.retryAt ?? 0) >= before + 60_000,
  );
  await assert.rejects(
    sendFill({ mode: "describe", text: SAID, language: null }, never, { send: server(() => Response.json({ error: "made_up" }, { status: 500 })).send }),
    (error: unknown) => error instanceof CloudFillProblem && error.code === "fill_failed",
  );
});

test("words too long, empty or over the byte limit never leave, and nothing is counted", async () => {
  const cases: [string, string, string][] = [
    ["too many characters", "word ".repeat(4001), "words_too_long"],
    ["no words", "   ", "words_empty"],
    // Under the character limit, over the server's 64 KB: JSON writes each of these as six bytes.
    ["too many bytes", `${"\u0001".repeat(11000)} words`, "words_too_long"],
    ["a language that is not a tag", SAID, "invalid_request"],
  ];
  for (const [name, text, code] of cases) {
    const { send, requests } = server();
    let sent = 0;
    await assert.rejects(
      sendFill({ mode: "describe", text, language: name.startsWith("a language") ? "en; drop" : null }, never, { send, sent: (words) => (sent += words) }),
      (error: unknown) => error instanceof CloudFillProblem && error.code === code,
      name,
    );
    assert.equal(requests.length, 0, name);
    assert.equal(sent, 0, name);
  }
  const long = await structureWords(draft(), never, {
    keywords: async (source) => ({ ...(await keywords()(source)), text: "word ".repeat(4001) }),
    engines: [cloudFillEngine({ send: server().send })],
  });
  assert.deepEqual(long.attempts.map((attempt) => [attempt.engine, attempt.status, attempt.cloudWords ?? 0]), [["keywords", "complete", 0], ["cloud", "failed", 0]]);
});

test("a fill that waits too long gives up and leaves the keyword card", async () => {
  const hang = ((_url: unknown, init?: RequestInit) =>
    new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as typeof fetch;
  await assert.rejects(
    sendFill({ mode: "describe", text: SAID, language: null }, never, { send: hang, timeoutMs: 20 }),
    (error: unknown) => error instanceof CloudFillProblem && error.code === "fill_timeout",
  );
  const result = await structureWords(draft(), never, { keywords: keywords(), engines: [cloudFillEngine({ send: hang, timeoutMs: 20 })] });
  assert.equal(result.lastBuild.engine, "keywords");
  assert.equal(result.attempts.at(-1)?.cloudWords, WORDS);
});

test("stopping a fill after its words left is a cancel that still carries the words for the ledger", async () => {
  const stop = new AbortController();
  const hang = ((_url: unknown, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      setTimeout(() => stop.abort(), 5);
    })) as typeof fetch;
  await assert.rejects(
    structureWords(draft(), stop.signal, { keywords: keywords(), engines: [cloudFillEngine({ send: hang })] }),
    (error: unknown) => {
      assert.ok(error instanceof StructureCancelled);
      assert.equal(error.name, "AbortError", "a page treats it as any other cancel");
      assert.deepEqual(error.attempts.map((attempt) => [attempt.engine, attempt.status, attempt.cloudWords ?? 0]), [["keywords", "complete", 0], ["cloud", "cancelled", WORDS]]);
      return true;
    },
  );
  // Stopped before anything left: a plain cancel, as before.
  const early = new AbortController();
  early.abort();
  await assert.rejects(structureWords(draft(), early.signal, { keywords: keywords(), engines: [cloudFillEngine({ send: server().send })] }), (error: unknown) => !(error instanceof StructureCancelled));
});

test("an engine on the device still never has its places used, and records no cloud words", async () => {
  const better: Initiative = { ...keywordSuggestion(draft(), SAID), name: "Orchard Learning Circle", locations: ["Somewhere the model guessed"], isGlobal: true };
  const browser: StructureEngine = { engine: "browser", model: "Browser-managed model", refine: async () => better };
  const result = await structureWords(draft(), never, { keywords: keywords([]), engines: [browser] });
  assert.deepEqual(result.suggestion.locations, []);
  assert.equal(result.suggestion.isGlobal, false);
  assert.deepEqual(ledgerRows("initiative", result.attempts, result.words).map((row) => row.cloudWords), [0, 0]);
});

test("cloud fill is tried only when a page passes it, and after any engine on the device", async () => {
  assert.deepEqual(await deviceEngines(), [], "no browser model here");
  assert.deepEqual(await structureEngines(), []);
  const cloud = cloudFillEngine({ send: server().send });
  assert.deepEqual(await structureEngines({ cloud }), [cloud]);
});

test("needs and offers come back as cards that pass the browser model's own checks", async () => {
  const chunks = [
    { key: "t1:0", text: "We need volunteers to prune the trees." },
    { key: "t1:1", text: "We need a small grant for tools." },
  ];
  const answer = {
    mode: "asks",
    items: [
      { sourceKey: "t1:0", title: "Volunteers to prune", description: null, capitalForms: ["living", "social"] },
      { sourceKey: "t1:1", title: "A small grant for tools", description: "For pruning tools.", capitalForms: ["financial"] },
    ],
    heard: 2,
  };
  const { send, requests } = server(() => Response.json(answer));
  let sent = 0;
  const extraction = await cloudAsks(chunks, "needs", never, { send, sent: (words) => (sent += words) });
  assert.deepEqual(JSON.parse(String(requests[0]?.init.body)), { mode: "asks", kind: "needs", chunks, language: null });
  assert.equal(sent, countWords(chunks.map((chunk) => chunk.text).join(" ")));
  assert.equal(extraction.heard, 2);
  assert.deepEqual(extraction.items.map((item) => [item.sourceKey, item.value.title, item.value.capitalForms, item.value.placeScope, item.value.exchangeTerms]), [
    ["t1:0", "Volunteers to prune", ["living", "social"], "anywhere", ["open"]],
    ["t1:1", "A small grant for tools", ["financial"], "anywhere", ["open"]],
  ]);
  for (const bad of [
    { ...answer, items: [{ ...answer.items[0], sourceKey: "made-up" }], heard: 1 },
    { ...answer, heard: 5 },
    ANSWER,
  ]) {
    await assert.rejects(cloudAsks(chunks, "needs", never, { send: server(() => Response.json(bad)).send }), (error: unknown) => error instanceof CloudFillProblem, JSON.stringify(bad));
  }
});

test("the status says whether cloud fill is on, read as data", async () => {
  assert.deepEqual(await fetchFillStatus(server(() => Response.json({ enabled: true, maxCharacters: 20000, maxBytes: 64000 })).send), { enabled: true, maxCharacters: 20000, maxBytes: 64000 });
  assert.deepEqual(await fetchFillStatus(server(() => Response.json({ enabled: "yes" })).send), { enabled: false, maxCharacters: 20000, maxBytes: 64000 });
  assert.equal(await fetchFillStatus(server(() => new Response("nope", { status: 500 })).send), null);
  assert.equal(await fetchFillStatus((async () => { throw new TypeError("offline"); }) as typeof fetch), null);
});

test("the contract's kinds of work and of support are the app's own", () => {
  assert.deepEqual([...FILL_LENSES].sort(), [...LensSchema.options].sort());
  assert.deepEqual([...FILL_CAPITALS].sort(), CAPITALS.map((capital) => capital.key).sort());
});

test("the ledger takes a cloud row, and every row and draft stored before still reads", () => {
  const row = { id: crypto.randomUUID(), step: "needs", engine: "cloud", model: CLOUD_FILL_MODEL, at: new Date().toISOString(), words: 12, cloudWords: 12, status: "complete", latencyMs: 900 };
  assert.deepEqual(RunSchema.parse(row), row);
  assert.throws(() => RunSchema.parse({ ...row, cloudWords: -1 }));
  assert.throws(() => RunSchema.parse({ ...row, cloudWords: 1.5 }));
  // Every row stored before cloud fill existed still reads as it was.
  for (const engine of ["keywords", "browser", "fixture"]) {
    const stored = { ...row, engine, model: "Stored before", cloudWords: 0 };
    assert.deepEqual(RunSchema.parse(stored), stored, engine);
  }
  const earlier = { ...row, engine: "browser", cloudWords: 0 };
  assert.throws(() => RunSchema.parse({ ...earlier, cloudWords: 3 }), "an engine on the device never records cloud words");
  const stored = { ...draft(), runs: [earlier], lastBuild: { engine: "browser", unreadFiles: 0, sourceCharacters: 10, files: [], fallback: false } };
  assert.doesNotThrow(() => DeviceDraftSchema.parse(stored));
  assert.doesNotThrow(() => DeviceDraftSchema.parse({ ...stored, runs: [row], lastBuild: { ...stored.lastBuild, engine: "cloud" } }));
});
