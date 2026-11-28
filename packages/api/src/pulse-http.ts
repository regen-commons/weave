import { boundedJson } from "./account-http.ts";
import { AccountError } from "./account-provider.ts";
import { parsePulseLink, parsePulseLinkResult, type PulseLink } from "./pulse-contract.ts";
import { isPulseToken, tokenDigest } from "./pulse-tokens.ts";

/**
 * POST /api/pulse follows a weekly update's email links with no sign-in (D50). Weave's pages send JSON from the
 * same origin: confirm an address, unsubscribe, or say the listings are still accurate. A mail client may
 * also unsubscribe in one step (RFC 8058), posting `List-Unsubscribe=One-Click` to the address in the
 * List-Unsubscribe header, which carries the token; that post comes from no origin. Only the token's digest
 * reaches Platform, and an answer never says whether another address is subscribed. GET does nothing, so a
 * link scanner that fetches the address cannot act on it.
 */
export function createPulseLinkHandler({ origin, follow }: {
  origin: string;
  follow: ((action: PulseLink["action"], digest: Buffer) => Promise<unknown>) | null;
}) {
  const respond = (status: number, body: unknown) => Response.json(body, { status, headers: {
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
    ...(status === 405 ? { Allow: "POST" } : {}),
  } });
  return async (request: Request): Promise<Response> => {
    try {
      if (request.method !== "POST") throw new AccountError(405, "method_not_allowed");
      const url = new URL(request.url);
      if (url.origin !== origin) throw new AccountError(403, "origin_required");
      const oneClick = url.searchParams.get("unsubscribe");
      let link: PulseLink;
      if (oneClick !== null) {
        const type = request.headers.get("content-type")?.split(";")[0]?.trim();
        const body = type === "application/x-www-form-urlencoded" || type === "multipart/form-data"
          ? (await request.text().catch(() => "")).slice(0, 2000) : "";
        // RFC 8058's body, as a form field in either encoding a mail client may use.
        const asked = type === "multipart/form-data"
          ? /name="?List-Unsubscribe"?\r?\n(?:[^\r\n]+\r?\n)*\r?\nOne-Click\r?\n/u.test(body)
          : /(^|&)List-Unsubscribe=One-Click($|&)/u.test(body.trim());
        if (!isPulseToken(oneClick) || url.searchParams.size !== 1 || !asked)
          throw new AccountError(400, "invalid_pulse_link");
        link = { action: "unsubscribe", token: oneClick };
      } else {
        if (request.headers.get("origin") !== origin) throw new AccountError(403, "origin_required");
        if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
          throw new AccountError(415, "json_required");
        try { link = parsePulseLink(await boundedJson(request)); }
        catch (error) { throw error instanceof AccountError ? error : new AccountError(400, "invalid_pulse_link"); }
      }
      if (!follow) throw new AccountError(503, "pulse_unavailable");
      return respond(200, parsePulseLinkResult(link.action, await follow(link.action, tokenDigest(link.token))));
    } catch (error) {
      const known = error instanceof AccountError ? error : new AccountError(503, "pulse_unavailable");
      return respond(known.status, { error: known.code });
    }
  };
}
