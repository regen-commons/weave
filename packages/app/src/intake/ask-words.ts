/**
 * A need or offer is one text and its kinds of support (DL-162). It is stored as a title of at most 140
 * characters and, where the text is longer, a description: either all of the text again, or the rest of it
 * from where the title was cut. These put the one text back together, and take it apart again to store it.
 * A description a person wrote as a second line of its own, which the form once asked for, is kept apart.
 */

/** The longest title a record holds. */
export const ASK_TITLE_LIMIT = 140;
/** The longest text the form and a record's description hold. */
const ASK_TEXT_MAX = 600;
/** A title cut from longer text fills most of its room, since it stops at the last word that fits. */
const CUT_TITLE_MIN = 100;

const oneLine = (text: string) => text.replace(/\s+/gu, " ").trim();

export interface AskWords {
  /** What the person said they need or can offer, whole. */
  readonly text: string;
  /** A second line that says something else, or null, as almost every need and offer has none. */
  readonly more: string | null;
}

export function askWords(title: string, description: string | null | undefined): AskWords {
  const head = oneLine(title), rest = oneLine(description ?? "");
  if (!rest || rest === head) return { text: head, more: null };
  const cut = head.length >= CUT_TITLE_MIN;
  // All of the text again, sometimes after the "We need" that a cut title leaves out.
  const at = rest.toLocaleLowerCase().indexOf(head.toLocaleLowerCase());
  if (head && (at === 0 || (cut && at > 0 && at <= 40))) {
    const whole = rest.slice(at);
    return { text: whole.charAt(0).toLocaleUpperCase() + whole.slice(1), more: null };
  }
  // The rest of the text: the title stops mid-sentence, and the next word would not have fitted in it.
  const next = rest.split(" ", 1)[0]!.length;
  if (cut && !/[.!?…]$/u.test(head) && head.length + 1 + next >= ASK_TITLE_LIMIT - 2) return { text: `${head} ${rest}`, more: null };
  return { text: head, more: rest };
}

/** The opening words that fit in a title, cut between words, without the comma or space the cut leaves. */
export function openingWords(text: string): string {
  const whole = oneLine(text);
  if (whole.length <= ASK_TITLE_LIMIT) return whole;
  // The last space within the limit, or the one just after it when a word ends there.
  const space = whole.slice(0, ASK_TITLE_LIMIT + 1).lastIndexOf(" ");
  const cut = space > 0 ? whole.slice(0, space).replace(/[\s,;:]+$/u, "") : "";
  return cut || whole.slice(0, ASK_TITLE_LIMIT).trimEnd();
}

/** One text as it is stored: the title alone where it fits, otherwise its opening words and all of it. */
export function splitWords(text: string): { title: string; description: string | null } {
  const whole = oneLine(text);
  return whole.length <= ASK_TITLE_LIMIT ? { title: whole, description: null } : { title: openingWords(whole), description: whole };
}

/** A stored need or offer as the form opens it. Words too long for one field keep the two they were stored in. */
export function openedForm(title: string, description: string | null): { title: string; description: string } {
  const { text, more } = askWords(title, description);
  if (more !== null) return { title: text, description: more };
  return text.length <= ASK_TEXT_MAX ? wordsInForm(text) : { title, description: description ?? "" };
}

/**
 * The form keeps the text as it is typed in the two fields a device's unfinished edits already hold, so no
 * stored edit changes shape: all of it in the description once it passes a title's length.
 */
export const formWords = (form: { title: string; description: string }): string =>
  form.description.startsWith(form.title) && form.description.length > form.title.length ? form.description : form.title;
export const wordsInForm = (text: string): { title: string; description: string } =>
  text.length <= ASK_TITLE_LIMIT ? { title: text, description: "" } : { title: text.slice(0, ASK_TITLE_LIMIT), description: text };
/** Whether a form holds a second line of its own, beside the text. */
export const hasSecondLine = (form: { title: string; description: string }): boolean =>
  !!form.description.trim() && formWords(form) === form.title;
