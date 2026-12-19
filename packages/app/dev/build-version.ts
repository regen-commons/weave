/**
 * Stamps every built HTML file and a precached `version.json` with a short deterministic hash of
 * the bundle. When a new service worker activates in an already-open tab, the app compares the
 * build stamp in the page against `version.json` from the active worker: a page loaded fresh via
 * network-first navigation already matches and stays quiet, while a tab left open from an earlier
 * deploy knows to offer a refresh and upgrade on its next navigation.
 */
import { createHash } from "node:crypto";
import type { Plugin } from "vite";

export const BUILD_META_NAME = "weave-build";
export const VERSION_FILE = "version.json";

export interface BundleEntry {
  readonly fileName: string;
  readonly content: string | Uint8Array;
}

/** Deterministic 12-character build stamp derived from every emitted chunk and asset. */
export function bundleBuildId(entries: readonly BundleEntry[]): string {
  const hash = createHash("sha256");
  const sorted = [...entries]
    .filter((entry) => entry.fileName !== VERSION_FILE && !entry.fileName.endsWith(".html"))
    .sort((a, b) => a.fileName.localeCompare(b.fileName));
  for (const entry of sorted) {
    hash.update(entry.fileName);
    hash.update("\0");
    hash.update(entry.content);
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 12);
}

/** Adds `<meta name="weave-build" content="...">` before `</head>`. */
export function withBuildMeta(html: string, buildId: string): string {
  const tag = `<meta name="${BUILD_META_NAME}" content="${buildId}">`;
  const existing = new RegExp(`<meta\\s+name="${BUILD_META_NAME}"\\s+content="[^"]*">`, "u");
  if (existing.test(html)) return html.replace(existing, tag);
  const headClose = html.indexOf("</head>");
  if (headClose === -1) throw new Error("Built HTML has no </head> tag.");
  return `${html.slice(0, headClose)}    ${tag}\n  ${html.slice(headClose)}`;
}

export function buildVersion(): Plugin {
  return {
    name: "weave-build-version",
    apply: "build",
    // Runs after prerender emits every HTML file, and before VitePWA scans dist/ for sw.js.
    enforce: "post",
    generateBundle(_options, bundle) {
      const entries: BundleEntry[] = [];
      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type === "chunk") entries.push({ fileName, content: item.code });
        else if (typeof item.source === "string" || item.source instanceof Uint8Array) {
          entries.push({ fileName, content: item.source });
        }
      }
      const build = bundleBuildId(entries);
      for (const [fileName, item] of Object.entries(bundle)) {
        if (fileName.endsWith(".html") && item.type === "asset" && typeof item.source === "string") {
          item.source = withBuildMeta(item.source, build);
        }
      }
      this.emitFile({ type: "asset", fileName: VERSION_FILE, source: JSON.stringify({ build }) });
    },
  };
}
