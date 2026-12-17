import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import tokens from "@regen-commons/design-system/tokens.json" with { type: "json" };
import react from "@vitejs/plugin-react";
import {
  type Connect,
  defaultClientConditions,
  defaultServerConditions,
  defineConfig,
  type Plugin,
} from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { previewSecurityHeaders } from "./dev/security-headers.ts";
import { answerApiRequest, type LoadEntry } from "./dev/api-bridge.ts";
import { firstPage } from "./dev/first-page.ts";
import { fontPreloads } from "./dev/font-preloads.ts";
import { linkPreviews } from "./dev/link-previews.ts";
import { firstFunds } from "./dev/first-funds.ts";
import { prerender } from "./dev/prerender.ts";
import { buildVersion } from "./dev/build-version.ts";
import { appManifest } from "./dev/manifest.ts";
import { themeColor } from "./dev/theme-color.ts";
import { isolateFixtureProjectOAuth } from "./dev/fixture-oauth-isolation.ts";
import { readsProduction } from "./dev/production-projects.ts";

/**
 * Answers /api/<name> from api/<name>.ts, the same entry files Vercel deploys, so the app
 * and its functions run from one server. The dev server loads the handlers' source;
 * `vite preview` imports the entries natively, so they load the compiled handlers in
 * packages/api/dist as deployed functions do.
 */
export function apiRoutes(): Plugin {
  const serve =
    (apiDir: string, load: LoadEntry): Connect.NextHandleFunction =>
    (request, response, next) => {
      answerApiRequest(request, response, apiDir, load).catch((error: unknown) => {
        if (response.headersSent) response.destroy();
        else next(error);
      });
    };
  return {
    name: "weave-api-routes",
    apply: "serve",
    configureServer(server) {
      if (process.env.WEAVE_ACCOUNT_FIXTURE === "1") server.middlewares.use("/__fixture", async (request, response) => {
        const body: Buffer[] = [];
        let size = 0;
        for await (const chunk of request) { size += chunk.length; if (size > 1024) { response.statusCode = 413; response.end(); return; } body.push(chunk); }
        const fixture = await server.ssrLoadModule("/dev/fixture-control.ts");
        const result: Response = await fixture.fixtureControl(new Request(`http://${request.headers.host}/__fixture${new URL(request.url ?? "/", "http://localhost").search}`, {
          method: request.method, headers: Object.fromEntries(Object.entries(request.headers).flatMap(([key, value]) => value === undefined ? [] : [[key, Array.isArray(value) ? value.join(", ") : value]])),
          ...(request.method === "POST" ? { body: Buffer.concat(body) } : {}),
        }));
        response.statusCode = result.status;
        result.headers.forEach((value, key) => response.setHeader(key, value));
        response.end(await result.text());
      });
      server.middlewares.use(
        "/api",
        serve(join(server.config.root, "api"), isolateFixtureProjectOAuth(process.env.WEAVE_ACCOUNT_FIXTURE === "1", async (name) => {
          // Opt-in and development only: the public project list alone is read from production,
          // by GET, with nothing of the browser's (dev/production-projects.ts).
          if (readsProduction(process.env.WEAVE_PRODUCTION_PROJECTS, name)) {
            const proxy = await server.ssrLoadModule("/dev/production-projects.ts");
            return proxy.productionPublicProjects();
          }
          if (["matching", "projects"].includes(name) && process.env.WEAVE_ACCOUNT_FIXTURE === "1") {
            const fixture = await server.ssrLoadModule("/dev/matching-fixture.ts");
            return { POST: name === "matching" ? fixture.matchingFixture
              : (request: Request) => fixture.projectEvidenceFixture(new URL(request.url).origin)(request) };
          }
          // The public list and one initiative's page over the fixture's own project and published listings.
          if (["public-projects", "public-initiative"].includes(name) && process.env.WEAVE_ACCOUNT_FIXTURE === "1") {
            const fixture = await server.ssrLoadModule("/dev/public-fixture.ts");
            return { GET: name === "public-projects" ? fixture.publicProjectsFixture : fixture.publicInitiativeFixture };
          }
          if (["account", "sign-in"].includes(name) && process.env.WEAVE_ACCOUNT_FIXTURE === "1") {
            const fixture = await server.ssrLoadModule("/dev/account-fixture.ts");
            return name === "account" ? fixture.accountFixture : {
              GET: (request: Request) => fixture.signInFixture(new URL(request.url).origin).GET(request),
              POST: (request: Request) => fixture.signInFixture(new URL(request.url).origin).POST(request),
            };
          }
          // A name with no entry file of its own is one vercel.json rewrites to a shared function.
          return existsSync(join(server.config.root, "api", `${name}.ts`)) ? server.ssrLoadModule(`/api/${name}.ts`) : undefined;
        })),
      );
    },
    configurePreviewServer(server) {
      const apiDir = join(server.config.root, "api");
      server.middlewares.use(
        "/api",
        serve(apiDir, isolateFixtureProjectOAuth(process.env.WEAVE_ACCOUNT_FIXTURE === "1",
          async (name) => existsSync(join(apiDir, `${name}.ts`)) ? import(pathToFileURL(join(apiDir, `${name}.ts`)).href) : undefined)),
      );
    },
  };
}

/**
 * The PDF maker (export), and pdf.js and its worker (reading a PDF in describe): files the service worker
 * leaves out of its first download and keeps once a page has loaded them. The small module that loads
 * pdf.js stays in the first download, so a PDF added offline is kept unread instead of stopping the read.
 */
const PDF_CHUNKS = ["**/pdf-document-*.js", "**/pdfjs-*.js", "**/pdf.worker.min-*.mjs"];
/** pdf.js's own chunk is called `pdfjs-`, apart from `pdf-` (describe/pdf.ts), so PDF_CHUNKS can name it. */
const chunkFileNames = (chunk: { moduleIds: readonly string[] }): string =>
  chunk.moduleIds.some((id) => id.includes("/node_modules/pdfjs-dist/")) ? "assets/pdfjs-[hash].js" : "assets/[name]-[hash].js";

/**
 * Allowlists for grouping tiny shared modules into two landing chunks (`shell` for entry
 * code and `browse` for schema-free list/card helpers) so Slow 4G does not pay 60+ HTTP/1.1
 * round-trips for 200-byte modules. `includeDependenciesRecursively: false` guarantees heavy
 * lazy chunks (Zod, matching, partner ranking, PDF, first-funds data) can never leak in.
 */
const SHELL_SHARED =
  /\/packages\/api\/(?:src|dist)\/(?:account-contract|page-preview|list-first-view|public-projects-contract|record-first-view|usage-contract)\.(?:ts|js)$|\/packages\/app\/src\/(?:routes|router|links|public-origin|register-worker|usage|theme|theme-color|first-view|record-first-view|landing-head|lazy-page|not-found-meta|capitals|dates|scroll-memory)\.ts$|\/packages\/app\/src\/router\.tsx$|\/packages\/app\/src\/account\/(?:context|door|SignInButton|SessionEndedNotice|busy|client|consent-chain|ownership|session-end|session-events|set-aside|SetAside|sign-in|warm)\.(?:ts|tsx)$|\/packages\/app\/src\/describe\/(?:blank|checked-hint|context|draft-context|use-draft)\.(?:ts|tsx)$|\/packages\/app\/src\/funding\/query\.ts$|\/packages\/app\/src\/initiative\/(?:header-status|ProjectConsent)\.(?:ts|tsx)$|\/packages\/app\/src\/install\/prompt\.ts$|\/packages\/app\/src\/social\/(?:context|project-choice)\.(?:ts|tsx)$|\/packages\/app\/src\/ui\/(?:AppHeader|BackLink|BottomNav|ButtonLink|CardSkeleton|Footer|Heading|Icon|Logo|Page|ThemeSwitch|UpdateNotice|dock|information-context|layouts|sections)\.(?:ts|tsx)$|\/packages\/app\/src\/feedback\/Feedback\.tsx$/u;

const UI_SHARED =
  /\/packages\/design-system\/behaviors\/(?:carousel|overlays|sheet)\.js$|\/packages\/app\/src\/listing\.ts$|\/packages\/app\/src\/describe\/(?:details|said|start-new)\.ts$|\/packages\/app\/src\/intake\/(?:finish|reviewable)\.ts$|\/packages\/app\/src\/initiative\/(?:list|status|use-card-status|use-drafts)\.ts$|\/packages\/app\/src\/shortlist\/(?:items|store|use-shortlist)\.(?:ts|tsx)$|\/packages\/app\/src\/ui\/(?:Card|Dialog|EmptyState|NumberedList|Section|StatusLine|Tag|TaskDialog|Tooltip|WorkTag|focus|section-level)\.(?:ts|tsx)$|\/packages\/app\/src\/data\/privacy\.ts$|\/packages\/app\/src\/install\/InstallGuide\.tsx$/u;

const LISTS_SHARED =
  /\/dist\/(?:domain|storage)\.mjs$|\/packages\/app\/src\/(?:filters|home|list-more)\.ts$|\/packages\/app\/src\/funding\/(?:change|client|deadline|details|entry-fund|facets|first-funds|fit|select|source|subject|workspace)\.(?:ts|tsx)$|\/packages\/app\/src\/partners\/(?:public-project|public-projects|PublicProjects|SharingReview)\.(?:ts|tsx)$|\/packages\/app\/src\/shortlist\/(?:ShortlistButton|ShortlistCount)\.(?:ts|tsx)$|\/packages\/app\/src\/ui\/(?:DescribePrompt|DetailSheet|FilterBar|Fit|ListEnd|ListingCard|Media|OpportunityCard|RadioMenu|ShareMenu|TileGrid|describe-door)\.(?:ts|tsx)$|\/packages\/app\/src\/record-share\.ts$/u;

const codeSplitting = {
  includeDependenciesRecursively: false,
  groups: [
    { name: "pdfjs", test: /\/node_modules\/pdfjs-dist\//u, priority: 50 },
    { name: "pdf-document", test: /\/src\/export\/pdf-document\.ts$|\/node_modules\/(?:pdf-lib|@pdf-lib|pako)\//u, priority: 50 },
    { name: "partner-ranking", test: /\/partner-(?:ranking|locality-data|concepts)/u, priority: 40 },
    { name: "validation", test: /\/node_modules\/zod\/|\/src\/validation\.ts$/u, priority: 40 },
    { name: "shell", test: SHELL_SHARED, priority: 25 },
    { name: "ui", test: UI_SHARED, priority: 22 },
    { name: "lists", test: LISTS_SHARED, priority: 20 },
  ],
};

/**
 * `--mode prototype` builds the app with its development examples for the review page in
 * docs/platform/prototype/preview: relative paths, routes in the URL fragment and no service
 * worker. Run it with NODE_ENV=development (`bun run prototype`) so the examples are included.
 */
export default defineConfig(({ mode }) => {
  const prototype = mode === "prototype";
  return {
    base: prototype ? "./" : "/",
    define: { __WEAVE_PROTOTYPE__: JSON.stringify(prototype) },
    // Artifact pages load fonts only as data: URIs or from Google Fonts, so the prototype carries
    // the design system's own faces inside its stylesheet (DL-057).
    // The deployed security policy loads images and fonts from the site itself only (img-src and
    // font-src 'self' in vercel.json), so the production build never inlines an asset as a data: URI.
    build: prototype
      ? { outDir: "dist-prototype", emptyOutDir: true, assetsInlineLimit: (file: string) => (file.endsWith(".woff2") ? true : undefined) }
      : { assetsInlineLimit: 0, rolldownOptions: { output: { chunkFileNames, codeSplitting } } },
    resolve: { conditions: ["source", ...defaultClientConditions] },
    preview: { headers: previewSecurityHeaders() },
    plugins: [
      react(),
      apiRoutes(),
      // Funding's first cards, built in from the catalog so they show with the page.
      firstFunds(),
      // After the preloads, the theme colours and the first-page script, so each section's copy of
      // index.html carries them too. The first views go into each copy once the link previews have
      // made it (dev/prerender.ts).
      ...(prototype ? [] : [fontPreloads(), themeColor(), firstPage(), linkPreviews(), prerender(), buildVersion()]),
      ...(prototype ? [] : [VitePWA({
        registerType: "autoUpdate",
        // The app registers the worker itself, once the page has loaded and the browser is idle
        // (src/register-worker.ts), so registering never lands in start-up's busy moments.
        injectRegister: false,
        manifest: appManifest(tokens.themes.light.surface),
        workbox: {
          // The plugin turns these on for autoUpdate only when it injects the register
          // code itself; without them a new version waits until every tab is closed.
          skipWaiting: true,
          clientsClaim: true,
          // Keep page HTML out of precache so online navigations go network-first and return
          // the latest deploy on a single refresh. Only shell.html and version.json are precached
          // alongside hashed assets so offline navigation always matches the cached assets.
          globPatterns: ["shell.html", "version.json", "**/*.{js,mjs,css,svg,woff2,webmanifest}", "assets/*.json"],
          // The PDF maker loads only when someone asks for a PDF, so an installed app does not
          // download it ahead of time on a phone's connection (DL-153). CSV export works offline.
          // The PDF reader and its worker load only when someone adds a PDF to describe an initiative,
          // and were half a megabyte, gzipped, of every first visit's download (14 December 2026).
          globIgnores: [...PDF_CHUNKS],
          // Disable Workbox's cache-first NavigationRoute so navigations hit the network first
          // via the runtimeCaching rule below, falling back to precached shell.html offline.
          navigateFallback: null,
          runtimeCaching: [
            {
              // Network-first page navigations: online visits and refreshes immediately receive
              // the newest HTML and hashed assets; offline or stalled connections fall back to
              // the active worker's precached shell.html.
              urlPattern: ({ request, url, sameOrigin }) =>
                sameOrigin &&
                request.mode === "navigate" &&
                !/^\/api\//u.test(url.pathname) &&
                !/^\/[^?]*\.[a-z0-9]+$/iu.test(url.pathname),
              handler: "NetworkFirst",
              options: {
                cacheName: "weave-navigations",
                networkTimeoutSeconds: 3,
                // Never persist page HTML in a separate runtime cache whose script hashes could
                // outlive precache cleanup; offline navigations always fall back to the active
                // worker's precached shell.html so HTML and cached assets stay in lockstep.
                cacheableResponse: { statuses: [0] },
                precacheFallback: { fallbackURL: "/shell.html" },
              },
            },
            {
              // Each PDF chunk is kept once it has loaded, so it works offline from then on.
              // Their names carry their content's hash, so a kept copy is never out of date.
              urlPattern: ({ url, sameOrigin }) => sameOrigin && /^\/assets\/(pdf-document|pdfjs)-[\w-]+\.js$|^\/assets\/pdf\.worker\.min-[\w-]+\.mjs$/u.test(url.pathname),
              handler: "CacheFirst",
              options: { cacheName: "weave-pdf", expiration: { maxEntries: 8 } },
            },
          ],
          // Only the imported public catalog release and screening assets, never device drafts.
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        },
      })]),
    ],
    // Workspace packages export their TypeScript source under the "source" condition, so
    // the dev server runs handlers from src/; deployed functions import the compiled files.
    ssr: {
      resolve: {
        conditions: ["source", ...defaultServerConditions],
        externalConditions: ["source", "node", "module-sync"],
      },
    },
  };
});
