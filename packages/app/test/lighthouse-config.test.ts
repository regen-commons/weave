import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Lighthouse CI drops a budget whose pattern matches no address, so a renamed route or a typo would stop
// gating without a word. These checks keep every address under exactly one performance budget.
type Assertion = [string, { minScore?: number; maxNumericValue?: number; aggregationMethod?: string }];
type Config = {
  ci: {
    collect: {
      startServerCommand: string;
      url: string[];
      numberOfRuns: number;
      settings?: { preset?: string };
    };
    assert: { assertMatrix: { matchingUrlPattern: string; assertions: Record<string, Assertion> }[] };
    upload: { target: string; outputDir?: string };
  };
};
const mobile = JSON.parse(readFileSync(new URL("../lighthouserc.json", import.meta.url), "utf8")) as Config;
const desktop = JSON.parse(readFileSync(new URL("../lighthouserc.desktop.json", import.meta.url), "utf8")) as Config;
const CONFIGS: readonly [label: string, config: Config][] = [
  ["mobile", mobile],
  ["desktop", desktop],
];
const matching = (config: Config, assertion: string) => (address: string) =>
  config.ci.assert.assertMatrix.filter((entry) => entry.assertions[assertion] && new RegExp(entry.matchingUrlPattern, "u").test(address));
const PRIVATE = ["/start/initiative", "/your-initiatives", "/settings"];

test("every address Lighthouse visits has exactly one performance budget, and every budget an address", () => {
  assert.deepEqual(desktop.ci.collect.url, mobile.ci.collect.url, "desktop covers the same routes as mobile");
  for (const [label, config] of CONFIGS) {
    const { url: urls } = config.ci.collect;
    for (const address of urls) assert.equal(matching(config, "categories:performance")(address).length, 1, `${label} ${address}`);
    for (const entry of config.ci.assert.assertMatrix.filter((e) => e.assertions["categories:performance"]))
      assert.ok(urls.some((address) => new RegExp(entry.matchingUrlPattern, "u").test(address)), `${label} ${entry.matchingUrlPattern}`);
  }
});

test("accessibility and best practices are 100 everywhere, and SEO on the public pages only", () => {
  for (const [label, config] of CONFIGS) {
    for (const address of config.ci.collect.url) {
      const score = (category: string) => matching(config, category)(address)[0]?.assertions[category]![1].minScore;
      assert.equal(score("categories:accessibility"), 1, `${label} accessibility ${address}`);
      assert.equal(score("categories:best-practices"), 1, `${label} best practices ${address}`);
      const seo = matching(config, "categories:seo")(address).length;
      // The private pages are kept out of search on purpose.
      assert.equal(seo, PRIVATE.some((path) => address.endsWith(path)) ? 0 : 1, `${label} SEO ${address}`);
    }
  }
});

test("largest contentful paint is gated at the PRD's 2 s bar on every route that meets it", () => {
  assert.equal(desktop.ci.collect.settings?.preset, "desktop");
  assert.equal(mobile.ci.collect.settings?.preset, undefined);
  for (const address of desktop.ci.collect.url) {
    const lcp = matching(desktop, "largest-contentful-paint")(address);
    assert.equal(lcp.length, 1, `desktop LCP ${address}`);
    assert.equal(lcp[0]!.assertions["largest-contentful-paint"]![0], "error", `desktop LCP error ${address}`);
    assert.equal(lcp[0]!.assertions["largest-contentful-paint"]![1].maxNumericValue, 2000, `desktop LCP 2 s ${address}`);
  }
  for (const address of mobile.ci.collect.url) {
    const lcp = matching(mobile, "largest-contentful-paint")(address);
    assert.equal(lcp.length, 1, `mobile LCP ${address}`);
    // /initiatives only warns: the budget dates from when its cards waited for the app's script with Certified off, as it
    // is locally and in CI. The server now draws the starter list there (e2e/first-view.spec.ts holds it to that).
    const expected = address.endsWith("/initiatives") ? "warn" : "error";
    assert.equal(lcp[0]!.assertions["largest-contentful-paint"]![0], expected, `mobile LCP ${expected} ${address}`);
    assert.equal(lcp[0]!.assertions["largest-contentful-paint"]![1].maxNumericValue, 2000, `mobile LCP 2 s ${address}`);
  }
});

test("Lighthouse runs three times on its own server, and keeps its reports off public storage", () => {
  for (const [label, config] of CONFIGS) {
    assert.equal(config.ci.collect.numberOfRuns, 3, label);
    const port = /serve\.mjs (\d+)$/u.exec(config.ci.collect.startServerCommand)?.[1];
    assert.ok(port && config.ci.collect.url.every((address) => new URL(address).port === port), label);
    // The interface checks use 4796 and its preview 4797; Lighthouse's server and preview must not meet them.
    assert.ok(![4796, 4797].includes(Number(port)) && ![4796, 4797].includes(Number(port) + 1), label);
    assert.equal(config.ci.upload.target, "filesystem", label);
  }
  assert.notEqual(mobile.ci.upload.outputDir, desktop.ci.upload.outputDir, "mobile and desktop keep separate report folders");
});
