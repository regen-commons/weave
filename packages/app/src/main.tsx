import "@regen-commons/design-system/css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { reportBrowserErrors } from "./usage.ts";
import { applyTheme, readTheme } from "./theme.ts";
import { App, preloadPage } from "./App.tsx";
import { connectReviewPage } from "./prototype.ts";
import { watchInstallOffer } from "./install/prompt.ts";
import { registerWorkerWhenIdle } from "./register-worker.ts";
import { currentRoute, routePath } from "./router.tsx";
import { retireFirstView } from "./first-view.ts";
import { keepRecordFirstView } from "./record-first-view.ts";

applyTheme(readTheme());

const root = document.getElementById("root");
if (!root) throw new Error("index.html must contain an element with the id root.");

if (__WEAVE_PROTOTYPE__) connectReviewPage();
// The browser's offer to install comes once, early, and is kept for the install guide.
else watchInstallOffer();

// The first page's code arrives before the first draw, so the page is drawn whole at once. A fetch
// that fails still draws the app, whose page then waits for its code under a Suspense boundary.
await preloadPage(currentRoute()).catch(() => {});
// If a prerendered first view has not painted yet (e.g. a fast local or cached load), let the
// browser commit that paint before React replaces #root so mount work never delays first paint.
if (
  root.hasAttribute("data-first-view") &&
  typeof performance !== "undefined" &&
  performance.getEntriesByType("paint").length === 0
) {
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}
// A record's page from a link arrives with its heading and summary drawn by the server. The record
// shows the same words while it loads, and the app's first draw takes the view's place. The words are
// kept first: retiring a view drawn for another address clears the root, the words with it.
keepRecordFirstView(root);
// On a return from Certified the root holds Home's view, which must not show even for a frame before
// the app draws: it is retired as a view drawn for another address, which clears it at once.
const returning = document.documentElement.hasAttribute("data-returning");
retireFirstView(root, returning ? "/?projectConsent" : routePath());
// The app has started, so the note for a page whose script never ran is not needed, nor, away from
// a return from Certified, the loading view index.html carries for one.
document.querySelector("[data-app-fallback]")?.remove();
if (!returning) document.querySelector("[data-returning-view]")?.remove();

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Offline support, once the page has loaded and the browser is idle. The prototype has no worker.
if (!__WEAVE_PROTOTYPE__) registerWorkerWhenIdle(window);
// Errors nothing caught, by type and Weave's own frames, when usage reporting is on.
reportBrowserErrors(window);
