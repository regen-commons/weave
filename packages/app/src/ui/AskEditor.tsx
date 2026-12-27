import { useEffect, useId, useRef, type FormEvent } from "react";
import { suggestEntryKinds } from "../intake/keywords.ts";
import { CAPITALS } from "../capitals.ts";
import { ASK_DESCRIPTION_LIMIT, SCOPES, STATUS, TERMS, URGENCY, type AskForm, type AskKind } from "../intake/contracts.ts";
import { ASK_TITLE_LIMIT, formWords, hasSecondLine, wordsInForm } from "../intake/ask-words.ts";
import { nearLimit } from "../describe/said.ts";
import type { AskFormField, AskProblem } from "../intake/state.ts";

/** Ask card editor: native fields, every kind equal, raw values owned by the device draft. */
export function AskEditor({
  kind,
  value,
  problem,
  onChange,
  onSave,
  onCancel,
  disabled = false,
  saveLabel,
}: {
  kind: AskKind;
  value: AskForm;
  /**
   * Why the last save failed, or null. A field it names is marked and takes the focus (WCAG 3.3.1), and
   * each failed save passes a new object, so the same problem twice moves the focus twice.
   */
  problem: AskProblem | null;
  onChange(value: AskForm): void;
  onSave(): void;
  onCancel(): void;
  disabled?: boolean;
  saveLabel?: string;
}) {
  const id = useId();
  const manualKinds = useRef(value.capitalForms.length > 0);
  // A second line is asked for no more (DL-162). One written earlier stays, to read, change or clear.
  const secondLine = useRef(hasSecondLine(value)).current;
  const words = secondLine ? value.title : formWords(value);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>("textarea, input")?.focus();
  }, []);
  // A save that failed on one field moves the focus there, where its error is read with it.
  useEffect(() => {
    if (!problem?.field) return;
    const target = document.getElementById(`${id}-${problem.field}`);
    (target?.matches("fieldset") ? target.querySelector<HTMLInputElement>("input") : target)?.focus();
  }, [problem]);
  const errorId = `${id}-error`;
  /** The error, said at the field it is about, which is in view when the focus arrives there. */
  const errorAt = (key: AskFormField | keyof AskForm) =>
    problem?.field === key ? (
      <p className="rc-error" role="alert" id={errorId}>
        {problem.message}
      </p>
    ) : null;
  /** What describes a field: its hint, and the error when the error is about it. */
  const described = (key: AskFormField | keyof AskForm, hint?: string) =>
    [hint, problem?.field === key ? errorId : undefined].filter(Boolean).join(" ") || undefined;
  const set = <K extends keyof AskForm>(key: K, next: AskForm[K]) => {
    if (key === "capitalForms") manualKinds.current = true;
    const updated = { ...value, [key]: next };
    if (!manualKinds.current && key === "description")
      updated.capitalForms = suggestEntryKinds(updated.title, updated.description);
    onChange(updated);
  };
  /** The one text, kept as typed in the two fields the stored form has. */
  const setWords = (next: string) => {
    const updated = { ...value, ...(secondLine ? { title: next } : wordsInForm(next)) };
    if (!manualKinds.current) updated.capitalForms = suggestEntryKinds(next, secondLine ? updated.description : null);
    onChange(updated);
  };
  function text(
    key:
      | "title"
      | "description"
      | "amountMin"
      | "amountMax"
      | "currency"
      | "timeframe"
      | "purpose"
      | "capacity"
      | "audience",
    label: string,
    max: number,
    hint?: string,
    multiline = false,
  ) {
    const attrs = {
      className: "rc-input",
      id: `${id}-${key}`,
      value: key === "title" ? words : value[key],
      maxLength: max,
      required: key === "title",
      disabled,
      "aria-describedby": described(key, hint ? `${id}-${key}-hint` : undefined),
      "aria-invalid": problem?.field === key || undefined,
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        key === "title" ? setWords(event.target.value) : set(key, event.target.value),
    };
    return (
      <div className="rc-field">
        <label htmlFor={`${id}-${key}`}>{label}</label>
        {hint && (
          <p className="rc-hint" id={`${id}-${key}-hint`}>
            {hint}
          </p>
        )}
        {errorAt(key)}
        {multiline ? (
          <textarea {...attrs} rows={3} />
        ) : (
          <input {...attrs} inputMode={key.startsWith("amount") ? "decimal" : undefined} />
        )}
      </div>
    );
  }
  const toggleCapital = (key: AskForm["capitalForms"][number]) =>
    set(
      "capitalForms",
      value.capitalForms.includes(key)
        ? value.capitalForms.filter((item) => item !== key)
        : [...value.capitalForms, key],
    );
  const toggleTerm = (term: AskForm["exchangeTerms"][number]) =>
    set(
      "exchangeTerms",
      term === "open"
        ? value.exchangeTerms.includes("open")
          ? []
          : ["open"]
        : value.exchangeTerms.includes(term)
          ? value.exchangeTerms.filter((item) => item !== term)
          : [...value.exchangeTerms.filter((item) => item !== "open"), term],
    );
  return (
    <form
      ref={form}
      className="rc-form rc-ask-editor"
      aria-label={kind === "needs" ? "Change this need" : "Change this offer"}
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSave();
      }}
    >
      {/* Words written before the shorter limit keep their length until they are changed (DL-111). */}
      {text(
        "title",
        kind === "needs" ? "What you need" : "What you can offer",
        secondLine ? ASK_TITLE_LIMIT : Math.max(ASK_DESCRIPTION_LIMIT, words.length),
        `${secondLine ? "" : `Up to ${ASK_DESCRIPTION_LIMIT} characters. `}${nearLimit(words.length, secondLine ? ASK_TITLE_LIMIT : ASK_DESCRIPTION_LIMIT)}`.trim() || undefined,
        true,
      )}
      {secondLine && text(
        "description",
        "In a line",
        Math.max(ASK_DESCRIPTION_LIMIT, value.description.length),
        `Clear this if the words above say it all. ${nearLimit(value.description.length, ASK_DESCRIPTION_LIMIT)}`.trim(),
        true,
      )}
      <fieldset
        id={`${id}-capitalForms`}
        disabled={disabled}
        className="rc-menu-group"
        aria-describedby={described("capitalForms")}
      >
        <legend>Kinds of support</legend>
        <p className="rc-hint">Suggested from your words. Add or remove any kind.</p>
        {errorAt("capitalForms")}
        {CAPITALS.map((capital) => (
          <label className="rc-menu-option" key={capital.key}>
            <input
              className="rc-check"
              type="checkbox"
              checked={value.capitalForms.includes(capital.key)}
              onChange={() => toggleCapital(capital.key)}
            />
            <span>
              {capital.title}: {capital.label}
            </span>
          </label>
        ))}
      </fieldset>
      {value.capitalForms.includes("financial") && (
        <>
          {text("amountMin", "Amount from", 60, "Optional. Use a dot for decimals, without grouping commas.")}
          {text("amountMax", "Amount up to", 60)}
          {text(
            "currency",
            "Currency",
            3,
            "A three-letter code, such as BRL, USD or EUR, when you add an amount.",
          )}
        </>
      )}
      {kind === "needs" ? (
        <>
          {text("timeframe", "When", 200, "A month and year is enough.")}
          <div className="rc-field">
            <label htmlFor={`${id}-urgency`}>Timeframe</label>
            <select
              className="rc-input"
              disabled={disabled}
              id={`${id}-urgency`}
              value={value.urgency}
              onChange={(event) => set("urgency", event.target.value as AskForm["urgency"])}
            >
              <option value="">Not stated</option>
              {Object.entries(URGENCY).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          {text("purpose", "What you would do with it", 400, undefined, true)}
        </>
      ) : (
        <>
          {text("timeframe", "When it is available", 200)}
          {text("capacity", "How much, how often", 200)}
          {text("audience", "Who it is for", 200)}
        </>
      )}
      <div className="rc-field">
        <label htmlFor={`${id}-scope`}>Where</label>
        <select
          className="rc-input"
          disabled={disabled}
          id={`${id}-scope`}
          value={value.placeScope}
          onChange={(event) => set("placeScope", event.target.value as AskForm["placeScope"])}
        >
          {Object.entries(SCOPES).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <fieldset id={`${id}-exchangeTerms`} className="rc-menu-group" disabled={disabled} aria-describedby={described("exchangeTerms")}>
        <legend>Terms you would accept</legend>
        {errorAt("exchangeTerms")}
        {Object.entries(TERMS).map(([key, label]) => (
          <label className="rc-menu-option" key={key}>
            <input
              className="rc-check"
              type="checkbox"
              checked={value.exchangeTerms.includes(key as keyof typeof TERMS)}
              onChange={() => toggleTerm(key as keyof typeof TERMS)}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <div className="rc-field">
        <label htmlFor={`${id}-status`}>Status</label>
        <select
          className="rc-input"
          disabled={disabled}
          id={`${id}-status`}
          value={value.status}
          onChange={(event) => set("status", event.target.value as AskForm["status"])}
        >
          {Object.entries(STATUS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {/* The problem has its place whether or not there is one, so it pushes nothing down. */}
      <p className="rc-error rc-status-slot" role="alert" id={problem?.field ? undefined : errorId}>
        {problem?.field ? "" : problem?.message}
      </p>
      <div className="rc-action-bar">
        <button className="rc-button" data-variant="primary" type="submit" disabled={disabled}>
          {saveLabel ?? (kind === "needs" ? "Keep This Need" : "Keep This Offer")}
        </button>
        <button className="rc-button" data-variant="quiet" type="button" disabled={disabled} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
