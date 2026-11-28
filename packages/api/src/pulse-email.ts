import type { PulseFrequency } from "./pulse-contract.ts";

/**
 * The two emails a weekly update sends (D50): the confirmation an address gets once, and the update itself.
 * Both are plain text with a matching simple HTML part. Every value from a record is escaped, links are
 * Weave's own, and nothing tracks opens or clicks.
 */
export interface PulseMessage {
  subject: string;
  text: string;
  html: string;
  headers: Record<string, string>;
}

/** A partner for one of the project's listings, as the update names it: public fields only. */
export interface PulsePartner {
  listingTitle: string;
  partnerName: string;
  title: string;
  kind: "need" | "offer";
  terms: string[];
  url: string;
}
/** A funding call closing soon that fits the listings' topics. */
export interface PulseFund {
  name: string;
  deadline: string;
  url: string;
}
export interface PulsePayload {
  partners: PulsePartner[];
  funds: PulseFund[];
  partnerKeys: string[];
}

const escape = (value: string) => value.replace(/[&<>"']/gu, character =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character]!);
/** One line of a record in a subject or text part: no line breaks, at most `max` characters. */
const line = (value: string, max = 140) => {
  const flat = value.replace(/[\r\n\t]+/gu, " ").replace(/\s{2,}/gu, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const paragraph = (text: string) => `<p style="margin:0 0 16px">${escape(text)}</p>`;
const link = (href: string, label: string) => `<a href="${escape(href)}">${escape(label)}</a>`;
const page = (body: string) =>
  `<!doctype html><html lang="en"><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#2c261c;max-width:560px;margin:0 auto;padding:24px">${body}</body></html>`;

const EVERY: Record<PulseFrequency, string> = { weekly: "every week", fortnightly: "every two weeks", monthly: "every four weeks" };

export function renderConfirmation({ confirmUrl, frequency }: { confirmUrl: string; frequency: PulseFrequency }): PulseMessage {
  const intro = `Someone signed in to Weave asked for a weekly update about a project's public listings at this address, sent ${EVERY[frequency]}.`;
  const ask = "Open this link to confirm. It works for 24 hours.";
  const ignore = "If you did not ask for this, ignore this email. Nothing will be sent, and the address is deleted.";
  return {
    subject: "Confirm your Weave weekly update",
    text: [intro, "", ask, confirmUrl, "", ignore].join("\n"),
    html: page([paragraph(intro), paragraph(ask), `<p style="margin:0 0 16px">${link(confirmUrl, "Confirm Weekly Update")}</p>`,
      paragraph(ignore)].join("")),
    headers: {},
  };
}

export function renderPulse({ payload, unsubscribeUrl, oneClickUrl, accurateUrl, settingsUrl }: {
  payload: PulsePayload;
  /** The page that unsubscribes when opened; the one-click address takes a mail client's POST. */
  unsubscribeUrl: string;
  oneClickUrl: string;
  accurateUrl: string;
  settingsUrl: string;
}): PulseMessage {
  const text: string[] = ["Your weekly update from Weave, made only from public listings and the funder catalog.", ""];
  const html: string[] = [paragraph("Your weekly update from Weave, made only from public listings and the funder catalog.")];
  if (payload.partners.length) {
    text.push("New partners for your listings");
    html.push(`<h2 style="font-size:18px;margin:24px 0 8px">New partners for your listings</h2><ul style="padding-left:20px;margin:0 0 16px">`);
    for (const partner of payload.partners) {
      const what = partner.kind === "offer" ? "offers" : "asks for";
      const summary = `${line(partner.partnerName, 120)} ${what} ${line(partner.title)}, for your "${line(partner.listingTitle)}".`;
      const shared = partner.terms.length ? ` Shared words: ${partner.terms.map(term => line(term, 40)).join(", ")}.` : "";
      text.push(`- ${summary}${shared}`, `  ${partner.url}`);
      html.push(`<li style="margin:0 0 8px">${escape(summary + shared)} ${link(partner.url, "See it in Weave")}</li>`);
    }
    text.push("");
    html.push("</ul>");
  }
  if (payload.funds.length) {
    text.push("Funding closing within three weeks");
    html.push(`<h2 style="font-size:18px;margin:24px 0 8px">Funding closing within three weeks</h2><ul style="padding-left:20px;margin:0 0 16px">`);
    for (const fund of payload.funds) {
      const summary = `${line(fund.name)}, closes ${fund.deadline}.`;
      text.push(`- ${summary}`, `  ${fund.url}`);
      html.push(`<li style="margin:0 0 8px">${escape(summary)} ${link(fund.url, "See it in Weave")}</li>`);
    }
    text.push("");
    html.push("</ul>");
  }
  const note = "Fit is about shared words and topics only. It is not eligibility; check each funder's own page.";
  const accurate = "Are your public listings still accurate? Confirm with one tap. Nothing is published or withdrawn.";
  const footer = "You get this because you can publish for this project and asked for it.";
  text.push(note, "", accurate, accurateUrl, "", footer, `Unsubscribe: ${unsubscribeUrl}`, `Change how often: ${settingsUrl}`);
  html.push(paragraph(note), `<p style="margin:0 0 16px">${escape(accurate)} ${link(accurateUrl, "Still Accurate")}</p>`,
    `<p style="margin:24px 0 8px;font-size:14px">${escape(footer)}</p>`,
    `<p style="margin:0;font-size:14px">${link(unsubscribeUrl, "Unsubscribe")}</p>`,
    `<p style="margin:0;font-size:14px">${link(settingsUrl, "Change How Often")}</p>`);
  return {
    subject: "Your Weave weekly update",
    text: text.join("\n"),
    html: page(html.join("")),
    // RFC 8058: a mail client may unsubscribe with one POST to this address, with no sign-in.
    headers: { "List-Unsubscribe": `<${oneClickUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

/** `send_unknown`: no answer came, so the message may have gone; it is never sent again. */
export type SendResult = { ok: true; id: string }
  | { ok: false; code: "provider_rejected" | "provider_unavailable" | "invalid_recipient" | "send_unknown" };
export interface PulseSender {
  send(to: string, message: PulseMessage, idempotencyKey: string): Promise<SendResult>;
}

/** The sender address setting: a display name and an address, such as `Weave <updates@mail.regencommons.com>`. */
const FROM = /^[A-Za-z0-9 ]{1,40} <[a-z0-9.+_-]{1,64}@[a-z0-9.-]{1,190}>$/u;

/**
 * Resend's single send, one message per address, with Resend's idempotency key so a retried send never arrives
 * twice. The response is read for the message ID only; the address is never logged.
 */
export function createResendSender({ apiKey, from, fetch: request = fetch, timeoutMs = 10_000 }: {
  apiKey: string; from: string; fetch?: typeof fetch; timeoutMs?: number;
}): PulseSender {
  if (!/^re_[A-Za-z0-9_]{8,200}$/u.test(apiKey) || !FROM.test(from)) throw Error("invalid_pulse_sender");
  return {
    async send(to, message, idempotencyKey) {
      let response: Response;
      try {
        response = await request("https://api.resend.com/emails", {
          method: "POST",
          headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
          body: JSON.stringify({ from, to: [to], subject: message.subject, text: message.text, html: message.html,
            headers: message.headers }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        return { ok: false, code: "send_unknown" };
      }
      if (response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const id = body !== null && typeof body === "object" ? (body as { id?: unknown }).id : undefined;
        return typeof id === "string" && /^[A-Za-z0-9_-]{1,200}$/u.test(id) ? { ok: true, id } : { ok: false, code: "send_unknown" };
      }
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 422) return { ok: false, code: "invalid_recipient" };
      if (response.status === 429 || response.status >= 500) return { ok: false, code: "provider_unavailable" };
      return { ok: false, code: "provider_rejected" };
    },
  };
}
