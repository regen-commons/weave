import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { parseBundle } from "../src/funding/catalog.ts";
import { firstFundsFile } from "../src/funding/first-funds.ts";

/** The module the app imports for Funding's first cards (`src/funding/first-funds-data.ts`). */
export const FIRST_FUNDS_MODULE = "virtual:first-funds";
const RESOLVED = `\0${FIRST_FUNDS_MODULE}`;

/** Both the list and individual record previews must use the catalog the worker validates. */
export function readFundingBundle(root: string, watch?: (file: string) => void) {
  const read = (name: string): unknown => {
    const file = join(root, "../../dist/data", `${name}.json`);
    watch?.(file);
    return JSON.parse(readFileSync(file, "utf8"));
  };
  return parseBundle(read("funders"), read("eligibility-rules"), read("program-conditions"));
}

/**
 * Builds Funding's first cards into the app from the catalog it bundles, so the page shows them
 * with its first render instead of after the 3.6 MB catalog (`funding/first-funds.ts`). They are
 * chosen as of the build; the page drops any that closed since. JSON.parse of a string is the
 * fastest way for a browser to read data this size.
 */
export function firstFunds(): Plugin {
  let root = process.cwd();
  return {
    name: "weave-first-funds",
    configResolved(config) {
      root = config.root;
    },
    resolveId: (id) => (id === FIRST_FUNDS_MODULE ? RESOLVED : undefined),
    load(id) {
      if (id !== RESOLVED) return;
      const file = firstFundsFile(readFundingBundle(root, path => this.addWatchFile(path)), new Date());
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(file))});`;
    },
  };
}
