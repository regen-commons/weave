/**
 * What Weave says about data, in one place. Two different things read from here: "What we store",
 * a short answer to the questions people ask first, and the data policy, which is the whole of it.
 *
 * Every sentence states what the code does today and nothing it does not guarantee:
 * - Sign-in is Certified's. Weave receives an identifier, never the email address, unless the
 *   person adds one for Certified, which Weave passes on and does not keep (`@weave/api` sign-in).
 * - A team save holds the checked card, kept needs and offers and kept funding details, and nothing
 *   else (`src/account/document.ts`). Saved copies are not encrypted in the database. Nothing is saved
 *   privately or shared for matching (DL-155, step 4), and Weave no longer lists, opens, downloads or
 *   deletes the private saves made before, which Regen Commons deletes (step 7, D49).
 * - Team workspaces and publishing are separate choices with their own readers, and a share made
 *   before can be withdrawn (`src/social/LiveExposure.tsx`).
 * - The assistant sends no words to a cloud model. When usage analytics are enabled, Weave's server
 *   sends limited events to PostHog: sign-in and search steps under a random ID per attempt; page
 *   names and a few actions under a random ID per tab visit that lapses after 30 quiet minutes; a
 *   browser error's type and Weave's own minified frames, never its message; and the API route and
 *   error type when a server request fails. No URL, record ID, words, account or IP address is sent
 *   (`src/usage.ts`, `@weave/api` usage-contract and usage).
 * - Talking uses speech on the device where the browser has it; elsewhere the browser's own speech
 *   service, only after the person agrees (`src/describe/speech.ts`,
 *   `src/describe/speech-consent.ts`). That service is the browser's, and it may send the audio away.
 * - Weave receives audio in one case only: a browser that cannot turn speech into text itself (no
 *   speech recognition at all, or a speech service that cannot work here, as in Brave), the server
 *   has cloud speech on, and the person agreed to its notice. The page then records and sends the
 *   recording once to `/api/transcribe`, which checks its quota before passing it to Cloudflare
 *   Workers AI. Weave stores and logs neither the audio nor the words. The device keeps the
 *   time and length of each recording sent, and nothing of its content
 *   (`src/describe/speech-cloud-log.ts`).
 * - The device notes in one word whether the browser's own speech service gave words here, so a
 *   service that cannot work is replaced by the cloud speech offer (`src/describe/speech-fallback.ts`).
 * - Someone's own AI assistant can read Weave's public data through `/api/mcp`. One of its tools takes
 *   a description, topics, countries and kind of applicant that the assistant sends, and ranks the fund
 *   list on Weave's server for that one answer; none of it is stored or logged
 *   (`find_funds_for_initiative` in `@weave/api` agent-tools, and the log line in `@weave/api` mcp-http).
 *   The server counts requests by address in memory only (`@weave/api` mcp-limit). This is not Weave's
 *   own assistant, which still sends no words to a cloud model.
 * - The Feedback tab sends the message, the kinds picked and the page's path under /weave, never its
 *   query, to `/api/feedback`. Weave's server passes those three to the Regen Commons website's
 *   `/api/feedback` with no cookie, header or address of the person's, keeps nothing, logs only the
 *   website's status when it did not confirm, and counts posts by address in memory only
 *   (`src/feedback/send.ts`, `@weave/api` feedback).
 * - The shortlist of funds and initiatives is kept in this browser only, never in an account, and saving
 *   does not include it (`src/shortlist/store.ts`). To show a shortlisted initiative, the page asks
 *   Weave's server for that one public project, as any list page does, with nothing of the person's
 *   attached (`src/shortlist/use-initiative-lookups.ts`). Exports are made on the device (DL-152, DL-153).
 * - One device backup can be deleted. A whole account cannot be deleted, yet.
 * Change a sentence here only with the code that makes it true.
 */
export type Term = readonly [question: string, answer: string];

export const STORAGE_SUMMARY: readonly Term[] = [
  [
    "On this device",
    "Your draft, conversations, files and backups stay in this browser. Only what you make public, or save to a team, leaves it. Your shortlist of funds and initiatives stays in this browser only.",
  ],
  [
    "When you save",
    "Only to a team workspace now: your checked card, the needs and offers you kept and your funding details. Conversations and files are not sent. Weave no longer keeps private saves.",
  ],
  [
    "Who can read a saved copy",
    "In Weave, only the teammates who have access to its team workspace. Saved copies are not encrypted, so the people who run the Regen Commons database could read them.",
  ],
  [
    "Sharing and publishing",
    "Nothing is published until you choose it, and you see what leaves first. Publishing on Certified is public. Weave no longer shares for matching, and shares made before have ended.",
  ],
  [
    "Talking and the assistant",
    "Your browser turns your voice into text, with its own speech service only after you agree. Weave receives a recording only if you agree to cloud speech, and does not keep it. The assistant reads words on this device.",
  ],
  [
    "Leaving",
    "Signing out keeps what is on this device. You can download it and delete backups in Settings. Deleting a whole account is not available yet.",
  ],
];

export const DATA_POLICY: readonly { title: string; body: readonly string[] }[] = [
  {
    title: "What Stays On This Device",
    body: [
      "Your draft, conversations, files, unfinished edits, assistant records, backups and shortlist are kept in this browser. Settings can download all of it, including files. To show a shortlisted initiative, Weave asks for that public project only, with nothing of yours.",
      "Clearing this site's data in your browser removes them. Work you have not downloaded or made public cannot be recovered after that.",
    ],
  },
  {
    title: "Signing In",
    body: [
      "You sign in with Certified, an account service separate from Weave. Certified handles your email address and the code it sends you.",
      "Weave receives an identifier for your Certified account and keeps you signed in on this browser with two cookies. You stay signed in for up to 30 days, unless you sign out or do not open Weave for 14 days. Weave does not keep the email address you sign in with. If you choose to add your email before signing in, Weave passes it to Certified, where it appears in the link and may be saved in browser history or request logs.",
    ],
  },
  {
    title: "Private Saves",
    body: [
      "Weave no longer saves initiatives privately. The private saves made before, each a checked card with the needs and offers you kept and your funding details, can no longer be opened, downloaded or deleted in Weave, and Regen Commons deletes them from its database. What is on this device is not changed.",
    ],
  },
  {
    title: "Teams, Sharing And Publishing",
    body: [
      "Each of these is its own choice, and each shows what leaves before you confirm.",
      "A team workspace can be read by the teammates who are given access to it. Publishing on Certified creates a public record that anyone, and other apps, can read. Weave no longer shares needs and offers with other signed-in people for matching, and those shared before have ended. Other initiatives find yours through your public listings.",
      "Opening or linking your Certified projects needs a separate permission, which Certified asks you for. Signing in goes on to that question. With it, Weave reads your Certified projects and the groups you belong to for as long as you stay signed in.",
      "Weave also uses that permission to check that you still belong to a group whenever you open or change its team workspace, its sharing, its invitations or who has access. If Certified says you have left the group, Weave stops your access to that workspace.",
      "Weave stores that permission encrypted on its server and can use it for up to 30 days. Signing out ends it: Weave can no longer use it and deletes its stored copy. If that deletion fails, the copy stays encrypted and unusable until it expires.",
      "Two things ask Certified again, for up to one hour each time: reading who else belongs to your group, and changing Certified itself, such as creating a project, adding a member, or publishing or withdrawing a listing.",
    ],
  },
  {
    title: "Weekly Update",
    body: [
      "If you can publish for a project, you can ask for a weekly email about it: new partners for its public listings and funding that closes soon. It is made only from public listings and the fund list, and it is off unless you ask for it.",
      "Weave keeps the email address you type for this alone, with how often you want the update. It sends one email to confirm the address, and nothing more until you confirm it. Resend delivers these emails for Weave, and keeps its own delivery records.",
      "Weave deletes the address when you unsubscribe, and within a day once its confirmation goes unused for 24 hours, once you can no longer publish for the project, or if the project's link or your account is removed. For a group project, Weave checks with Certified that you still belong to the group whenever you open the project, and the update stops if you have not opened it for 90 days. Each update's contents hold no address and are deleted after 30 days.",
      "To limit misuse, Weave counts confirmation emails by a code made from the address with a secret key, not by the address itself, and deletes the count after a day.",
      "The still accurate link records only the date you confirmed your listings. It never publishes or withdraws anything.",
    ],
  },
  {
    title: "Talking",
    body: [
      "When you talk, your browser turns your voice into text wherever it can, and gives Weave only the words.",
      "Where your browser can do that on this device, the audio stays here. Where it cannot, your browser can send your voice to its own speech service instead. Weave asks before the first time, and you can turn it off in Settings. That service belongs to your browser, so its own terms apply.",
      "Some browsers cannot turn speech into text themselves. Where Weave offers cloud speech there, and only if you agree, Weave records what you say and, when you press Stop or the recording reaches its limit of three minutes at most, sends it once through its own server to Cloudflare Workers AI, which turns it into text. Discard drops it unsent. Weave does not keep the recording or the words on its server. Cloudflare says it does not keep them or use them to train models. The recording may be processed outside your country. This device notes when a recording was sent and how long it was, and Settings shows how many. Weave asks before the first time, and you can turn it off in Settings.",
      "To limit misuse, Weave counts requests using a short-lived code based on your internet address. This count stays with Weave.",
      "Where your browser's own speech service gives no words back, this device notes that, and nothing of what you said, so Talk It Out can offer cloud speech instead. Use Browser Speech Again in Settings forgets it.",
      "On a phone, your keyboard's microphone key is part of the phone, not Weave.",
    ],
  },
  {
    title: "The Assistant",
    body: [
      "The assistant reads your words on this device, with keyword rules or a model already built into your browser, and only after you choose it. The assistant sends no words to a cloud model.",
      "Places are kept as you wrote them, with no map lookup.",
    ],
  },
  {
    title: "An AI Assistant You Connect",
    body: [
      "You can connect your own AI assistant, such as Claude, to Weave. This is separate from Weave's own assistant. It can then search the fund list and the public initiatives, which anyone can read.",
      "If you ask it to find funds for your initiative, it sends Weave your description and any topics, countries and kind of applicant it adds. Weave compares them with the fund list on its server for that one answer, and does not store or log them. What your assistant keeps is up to that assistant, not Weave.",
      "To limit misuse, the server counts requests by network address in its memory. It does not save those counts.",
    ],
  },
  {
    title: "Feedback",
    body: [
      "The Feedback tab sends what you write, the kinds of feedback you pick and the address of the page you are on, without its search or filters. Nothing else from Weave or this device goes with it, and you do not need to sign in.",
      "Weave's server passes it to the Regen Commons website, which keeps it privately for the Regen Commons stewards, with the website's own feedback. Your network address is not passed on. Weave does not keep your feedback. When the website does not confirm it, Weave logs the website's answer code and nothing else.",
      "To limit misuse, Weave's server counts feedback by network address in its memory. It does not save those counts.",
    ],
  },
  {
    title: "Public Initiatives",
    body: [
      "The Initiatives list shows projects that are already public on Certified. Weave reads that public list each day and keeps a copy of each project's public description.",
    ],
  },
  {
    title: "Other Services",
    body: [
      "Weave may send PostHog the pages you open and a few steps you take: signing in, searching, saving to a team, publishing and adding to your shortlist. Each page is sent by its name, such as Funding, never by its address or the record on it.",
      "Each sign-in or search attempt gets its own random code. The rest of a visit shares one random code, which this tab forgets after 30 minutes without activity. PostHog can see where people stop, but it cannot connect one visit to another or to you.",
      "When something on a page breaks, Weave sends the kind of error and where it happened in Weave's own code, never the error's message, which could contain what you typed. Weave's server also tells PostHog which part of Weave failed when one of its own requests fails.",
      "The events contain no account details, search words, initiative contents or internet address. PostHog can keep these events for up to a year.",
      "Weave skips these events if your browser sends Global Privacy Control. Session replay and automatic click tracking are off. The services that host Weave and handle sign-in keep their own request logs.",
    ],
  },
  {
    title: "Deleting And Leaving",
    body: [
      "Signing out ends your session and keeps this device's draft and backups. You can delete device backups in Settings.",
      "Deleting a whole account is not available in Weave yet.",
    ],
  },
];

/**
 * What signing in and saving do, said the same way wherever they are offered: the account dialog,
 * the example door, Your Initiatives and Settings. Signing in establishes who the person is and
 * moves nothing (`src/account/sign-in.ts`). Saving is a separate press and sends what
 * `accountDocument` holds. The session renews for up to 30 days, and ends after 14 days without
 * use (`SESSION_CAP_SECONDS` and `RENEWAL_SECONDS` in `@weave/api`).
 */
export const SIGN_IN = {
  offer: "Sign in with Certified to make your initiative public, or to link a project you already have there. Your draft stays on this device.",
  effect: "Signing in only says who you are. Nothing is published or loaded until you choose it.",
  /** Said before a sign-in that goes on to project access (DL-137). */
  projectsNext: "Certified will ask to confirm it is you, then to let Weave read your projects for as long as you stay signed in.",
  /** The same, where the page has just said the initiatives are only in this browser. */
  withProjects:
    "Signing in says who you are, and Certified then asks to let Weave read your projects for as long as you stay signed in. Nothing of yours is published until you choose it.",
  /** DL-155: nothing is saved privately in Weave any more. A draft leaves the device only as what is made public. */
  saved:
    "Conversations, files, unfinished edits and assistant records stay on this device. Making it public sends the needs and offers you choose and your project's details. Saving to a team workspace sends the checked card, needs, offers and funding details.",
  session: "You stay signed in on this browser for up to 30 days. If you do not open Weave for 14 days, you are signed out sooner.",
} as const;

/**
 * What Certified is, in the order people ask. Each line says only what Weave does today: sign-in
 * gives Weave an identity and no email address, and reading projects takes a separate permission.
 */
export const CERTIFIED_FACTS = [
  [
    "What it is",
    "A free account for your profile and your work. It does not belong to Weave or to any one app. The Hypercerts Foundation runs it.",
  ],
  [
    "Why Weave uses it",
    "So you do not need a separate Weave account. The same sign-in works in other apps that use Certified.",
  ],
  [
    "How you sign in",
    "Certified emails you a code, so there is no password. If you are new, you can join there and come straight back.",
  ],
  [
    "What Weave learns",
    "Who you are on Certified, so your saved work is yours. Weave does not keep an email address from sign-in.",
  ],
  [
    "Your projects",
    "Weave reads your Certified projects and groups only after you give a separate permission on Certified. It lasts for as long as you stay signed in.",
  ],
] as const;
