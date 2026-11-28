import { useEffect, useState } from "react";
import { AccountFailure } from "../account/client.ts";
import { keepOutOfSearch, robotsNoindex } from "../not-found-meta.ts";
import { pathTo } from "../routes.ts";
import { ButtonLink } from "../ui/ButtonLink.tsx";
import { Heading } from "../ui/Heading.tsx";
import { Doorway } from "../ui/layouts.tsx";
import { followLink, linkOutcome, LINK_PAGES, linkToken } from "../initiative/weekly-update.ts";

/**
 * A weekly update's email link (D50): confirm the address, unsubscribe, or say the listings are still accurate.
 * The token comes in the address's fragment, which no server receives, and leaves the address bar at once. The
 * page acts only when the button is pressed, so a mail scanner opening the link does nothing.
 */
export function WeeklyUpdateLink({ action }: { action: "confirm" | "unsubscribe" | "accurate" }) {
  const page = LINK_PAGES[action];
  const [token] = useState(() => linkToken(window.location.hash));
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<ReturnType<typeof linkOutcome> | null>(null);
  useEffect(() => keepOutOfSearch(document.head, () => robotsNoindex(document)), []);
  useEffect(() => {
    if (window.location.hash) history.replaceState(history.state, "", window.location.pathname);
  }, []);
  async function follow() {
    if (!token) return;
    setBusy(true);
    try { setOutcome(linkOutcome(await followLink({ action, token }))); }
    catch (error) {
      setOutcome({ tone: "warning", line: error instanceof AccountFailure && error.code === "connection_failed"
        ? "Reconnect, then press the button again." : "That did not work. Try again in a minute." });
    } finally {
      setBusy(false);
    }
  }
  const done = outcome?.tone === "success" || outcome?.tone === "info";
  return (
    <Doorway>
      <Heading level={1} size="page">{page.title}</Heading>
      {token ? <p className="rc-prose">{page.intro}</p>
        : <p className="rc-prose">This link is missing its code. Open it again from the email, all in one piece.</p>}
      {outcome && <p className="rc-notice" data-tone={outcome.tone} role={outcome.tone === "warning" ? "alert" : "status"}>{outcome.line}</p>}
      {token && !done && (
        <div className="rc-action-bar">
          <button className="rc-button" data-variant="primary" type="button" disabled={busy} onClick={() => void follow()}>
            {busy ? "Working" : page.action}
          </button>
        </div>
      )}
      <ButtonLink href={pathTo("your-initiative")} variant="secondary">Open Your Initiative</ButtonLink>
    </Doorway>
  );
}
