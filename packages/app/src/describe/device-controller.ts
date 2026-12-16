import { DraftController } from "./controller.ts";
import { IndexedDraftRepository } from "./indexed-repository.ts";
import { broadcastChannel, sessionPointer } from "./tabs.ts";

// One controller for the tab. Its pointer keeps the tab on its draft across a reload, and the
// channel tells the browser's other tabs about each write (DL-112). Kept in its own module so the
// entry bundle loads IndexedDB and Zod draft validation lazily instead of before the first draw.
let singleton: DraftController | undefined;

export function deviceController(): DraftController {
  return (singleton ??= new DraftController(new IndexedDraftRepository(), {
    pointer: sessionPointer(() => (typeof window === "undefined" ? undefined : window.sessionStorage)),
    channel: broadcastChannel(),
  }));
}
