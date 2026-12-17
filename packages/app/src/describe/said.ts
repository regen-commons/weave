import { EMPTY_INITIATIVE } from "./blank.ts";
import type { DeviceDraft, FieldKey, Initiative, RecordForm } from "./contracts.ts";
import { DETAIL_KEYS, keptDetails, previewFields } from "./details.ts";

/**
 * How long About it can be when written now (DL-111). A card saved before that may hold up to
 * 800 characters, which the schemas still accept so it stays readable and saveable.
 */
export const ABOUT_LIMIT = 400;
/** As many characters as the box takes by typing or talking. */
export const SAID_LIMIT = 20000;
/** Upper bound stored on a draft for earlier guided conversation answers. */
const STORED_SAID_LIMIT = 50000;
/** Maximum attachment size accepted on the device (25 MB, matching source-contracts.ts). */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const NAME_HELP = "Add a name for your initiative.";
const PLACES_HELP = "Use up to eight places, each up to 120 characters.";
const LINK_HELP = "Use a web address, such as example.org.";
const ABOUT_HELP = `Keep About it to ${ABOUT_LIMIT} characters or fewer.`;
const BOX_FULL =
  "The box takes 20,000 characters, and this would be more. You can shorten what is here. Nothing has been removed.";

/**
 * A problem with what the person typed, said in a sentence the page can show as it is. `field`
 * is the one of the four fields it is about, so the page can say it there (DL-127); a problem
 * with the box has none.
 */
export class FieldsProblem extends Error {
  readonly field: FieldKey | undefined;
  constructor(message: string, field?: FieldKey) {
    super(message);
    this.field = field;
  }
}

export const formFrom = (fields: Initiative): RecordForm => ({
  name: fields.name,
  where: fields.isGlobal ? "Global" : fields.locations.join("; "),
  about: fields.description,
  links: fields.links.join("\n"),
});

/** What the four fields show, and so what Continue reads. */
export function fieldsForm(draft: DeviceDraft): RecordForm {
  return draft.form ?? formFrom(previewFields(draft));
}

/**
 * What the box holds: the words the person said or typed. A draft from the earlier guided
 * conversation shows everything it held there, in the order it was given.
 */
export function saidText(draft: DeviceDraft): string {
  const link = draft.pendingLink.trim();
  if (!draft.turns.length && !link) return draft.composer;
  const answers = draft.turns.map((turn) => draft.answerEdits[turn.id]?.trim() || turn.text);
  return [...answers, draft.composer, link].filter((part) => part.trim()).join("\n\n");
}

/** What the page says under a box that holds more than it takes, so typing that adds nothing is explained. */
export function boxNote(said: string): string {
  return said.length > SAID_LIMIT
    ? "This is more than the box takes, so you can shorten it but not add to it. Fill In The Fields still reads it."
    : "";
}

function listed(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

export function readingNote(words: boolean, files: number): string {
  const what = [words ? "your words" : "", files ? (files === 1 ? "your file" : "your files") : ""].filter(Boolean);
  return `Reading ${listed(what.length ? what : ["your words"])} on this device.`;
}

function linkSlots(form: RecordForm): { main: string; others: string[] } {
  const [first = "", ...rest] = form.links.split("\n");
  const [main = "", ...sameLine] = first.trim().split(/\s+/u).filter(Boolean);
  return { main, others: [...sameLine, ...rest.flatMap((line) => line.trim().split(/\s+/u).filter(Boolean))] };
}
export const mainLink = (form: RecordForm): string => linkSlots(form).main;
export const otherLinks = (form: RecordForm): string[] => linkSlots(form).others;
export function withMainLink(form: RecordForm, link: string): string {
  const others = otherLinks(form);
  return others.length ? [link.trim(), ...others].join("\n") : link.trim();
}
export function nearLimit(length: number, limit: number): string {
  return length >= limit * 0.8 ? `${length} of ${limit}` : "";
}

function completeLink(typed: string): string {
  const link = typed.trim();
  if (!link || /^[a-z][a-z\d+.-]*:/iu.test(link)) return link;
  return /^[^\s/?#@:]+\.[^\s/?#@:]+(?::\d+)?(?:[/?#]\S*)?$/u.test(link) ? `https://${link}` : link;
}

function validHttpLinks(text: string): string[] | null {
  const links = text.split(/\s+/u).filter(Boolean).map(completeLink);
  if (links.length > 6) return null;
  for (const link of links) {
    if (link.length > 2048) return null;
    try {
      const url = new URL(link);
      if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) return null;
    } catch {
      return null;
    }
  }
  return links;
}

/** Schema-free equivalent of `revise` for live input on Describe; persistence validates on write. */
export function reviseDraftInput(draft: DeviceDraft, change: Partial<DeviceDraft>, input = false): DeviceDraft {
  const links = [...new Set(change.links ?? change.publicEdits?.links ?? draft.links)];
  const publicEdits = { ...(change.publicEdits ?? draft.publicEdits), links };
  const form = change.form === undefined ? draft.form : change.form;
  return {
    ...draft,
    ...change,
    links,
    publicEdits,
    form: form && change.links ? { ...form, links: links.join("\n") } : form,
    revision: draft.revision + 1,
    mark: crypto.randomUUID(),
    updatedAt: new Date().toISOString(),
    ...(input ? { inputVersion: draft.inputVersion + 1, confirmed: null } : {}),
  };
}

/** Synchronous schema-free update when typing in the box; persistence validates on write. */
export function changeSaidInput(draft: DeviceDraft, text: string): DeviceDraft {
  if (text.length > SAID_LIMIT && (text.length > saidText(draft).length || text.length > STORED_SAID_LIMIT))
    throw new FieldsProblem(BOX_FULL);
  return reviseDraftInput(draft, { composer: text, turns: [], answerEdits: {}, pendingLink: "" }, true);
}

/** Synchronous schema-free update when typing in the four fields; Continue runs full field checks. */
export function editFieldsInput(draft: DeviceDraft, form: RecordForm): DeviceDraft {
  const before = fieldsForm(draft);
  const isGlobal = /^(global|worldwide|em todo o mundo)$/iu.test(form.where.trim());
  const locations = isGlobal
    ? []
    : form.where
        .split(/[;\n]/u)
        .map((value) => value.trim())
        .filter(Boolean);
  const nextEdits: DeviceDraft["publicEdits"] = {
    ...draft.publicEdits,
    name: form.name,
    description: form.about,
    ...(locations.length <= 8 && locations.every((value) => value.length <= 120) ? { locations, isGlobal } : {}),
  };
  const links = validHttpLinks(form.links);
  if (links) nextEdits.links = links;
  return reviseDraftInput(
    draft,
    {
      mode: "fields",
      form,
      filled: draft.filled.filter((key) => form[key] === before[key]),
      publicEdits: nextEdits,
    },
    true,
  );
}

/**
 * What About it already read on this card before now: as last continued, as built, and as saved
 * to the account. A card from before the shorter limit may hold more than it, and keeps it.
 */
export function earlierAbouts(draft: DeviceDraft): string[] {
  let saved = "";
  try {
    const document: unknown = JSON.parse(draft.account.saved?.contentKey ?? "null");
    const description = (document as { initiative?: { description?: unknown } } | null)?.initiative?.description;
    if (typeof description === "string") saved = description;
  } catch {
    /* A binding that cannot be read names no earlier words. */
  }
  return [draft.confirmed?.description ?? "", draft.proposal?.description ?? "", saved].filter(Boolean);
}

/**
 * Reads the four fields as typed, or throws a FieldsProblem that says what to fix. About it is
 * held to its limit, except for words a card already held before the limit was shortened.
 */
export function readFields(form: RecordForm, earlier: readonly string[] = []) {
  if (!form.name.trim()) throw new FieldsProblem(NAME_HELP, "name");
  if (form.about.length > ABOUT_LIMIT && !earlier.includes(form.about)) throw new FieldsProblem(ABOUT_HELP, "about");
  const isGlobal = /^(global|worldwide|em todo o mundo)$/iu.test(form.where.trim());
  const locations = isGlobal
    ? []
    : form.where
        .split(/[;\n]/u)
        .map((value) => value.trim())
        .filter(Boolean);
  if (
    form.name.length > 200 ||
    form.about.length > 800 ||
    locations.length > 8 ||
    locations.some((value) => !value.length || value.length > 120)
  ) {
    throw new FieldsProblem(PLACES_HELP, "where");
  }
  const links = validHttpLinks(form.links);
  if (!links) throw new FieldsProblem(LINK_HELP, "links");
  return { name: form.name, description: form.about, locations, isGlobal, links };
}

/**
 * Continue from the describe step. The card is the four fields as they read, with the details
 * the person tapped; the suggestions they left in pencil stay suggestions and are not on the
 * card. Nothing is left to check on another page. Throws a FieldsProblem when the fields cannot
 * make a card.
 */
export function continueDescribe(draft: DeviceDraft): DeviceDraft {
  const typed = readFields(fieldsForm(draft), earlierAbouts(draft));
  const details = keptDetails(draft);
  const links = [...new Set(typed.links)];
  const publicEdits = { ...typed, links };
  const proposal = draft.proposal ?? { ...EMPTY_INITIATIVE, ...publicEdits, confidence: 1 };
  const confirmed: Initiative = {
    ...proposal,
    ...publicEdits,
    ...details,
    name: publicEdits.name.trim(),
    links: [...links],
  };
  return reviseDraftInput(draft, {
    mode: "fields",
    links,
    publicEdits,
    proposal,
    proposalVersion: draft.inputVersion,
    derivedEdits: details,
    kept: [...DETAIL_KEYS],
    removed: [],
    reviewEdits: {},
    confirmed,
    lastBuild: draft.lastBuild ?? {
      engine: "manual",
      unreadFiles: draft.attachments.length,
      sourceCharacters: typed.description.length,
      files: [],
      fallback: false,
    },
  });
}
