import { useEffect, useState } from "react";
import { uuid } from "@weave/api/account-contract";
import { useDraft } from "../describe/use-draft.ts";
import { newDraft } from "../describe/blank.ts";
import { useWorkspaceFunding } from "../funding/workspace.ts";
import { NO_INITIATIVE, workspaceChoiceId } from "../funding/subject.ts";
import type { FundingSubject } from "../funding/use-catalog.ts";
import { requestPublicInitiative, type InitiativeLookup } from "../partners/public-initiative.ts";
import { useSocial } from "../social/context.tsx";
import { choiceStorage, chosenProjectUri } from "../social/project-choice.ts";
import type { CertifiedRecord } from "../social/fixture.ts";
import { boundCardId, linkedProject, standsForProject } from "./list.ts";
import { cardName } from "./status.ts";
import { useListedDrafts } from "./use-drafts.ts";

type Choice = {
  id: string;
  name: string;
  uri?: string | undefined;
  card?: FundingSubject;
  workspaceId?: string;
  project?: CertifiedRecord;
};

/** Read only the selected project. No link, draft, intake suggestions or workspace visit is stored. */
function useProjectComparison(record: CertifiedRecord | undefined, partners: boolean) {
  const [read, setRead] = useState<{
    record: CertifiedRecord;
    card?: FundingSubject;
    listing?: InitiativeLookup;
    problem?: string;
  }>();
  useEffect(() => {
    if (!record) return;
    const abort = new AbortController();
    async function load(project: CertifiedRecord) {
      if (partners) {
        const listing = await requestPublicInitiative(project.uri, abort.signal);
        if (!abort.signal.aborted) setRead({ record: project, listing });
      } else {
        const { withProjectDetails } = await import("./import.ts");
        const card = withProjectDetails(newDraft(), project);
        if (!abort.signal.aborted) setRead({ record: project, card });
      }
    }
    void load(record).catch(() => {
      if (!abort.signal.aborted) setRead({ record, problem: "Weave could not open this project. Choose another initiative or try again." });
    });
    return () => { abort.abort(); setRead(undefined); };
  }, [record, partners]);
  return record && read?.record === record ? read : undefined;
}

/**
 * The pick made on the initiative last compared. Its sheet and its page are the same record, so View Full Details
 * and Back keep the pick (DL-162). It lasts while the app is open, and another initiative starts afresh.
 */
let kept: { readonly projectUri: string; readonly picked: string } | null = null;

/** A record owns only its selection. Re-resolve it against current permissions on every render. */
export function useComparison({ browsing = false, workspaceId = null, projectUri }: {
  browsing?: boolean; workspaceId?: string | null; projectUri?: string;
} = {}) {
  const { draft, ready } = useDraft();
  const listed = useListedDrafts();
  const social = useSocial();
  const state = social?.state;
  const owner = state?.identity?.id;
  const workspaces = state?.identity ? (state.workspaces ?? []) : [];
  // A personal workspace represents the public project, never a private save (DL-155).
  const records = state?.identity ? [...state.records, ...workspaces.filter(item => !item.group)] : [];
  const teams = workspaces.filter(item => item.group);
  const storage = choiceStorage();
  const drafts: Choice[] = listed.map(card => {
    const chosen = chosenProjectUri(storage, owner, card.id);
    const link = card.id === draft.id && state?.identity && state.project
      ? state.project : linkedProject(chosen, boundCardId(card, owner), [...records, ...teams]);
    return { id: card.id, name: cardName(card), card, uri: link?.uri ?? chosen ?? undefined };
  });
  const options = [...drafts];
  for (const team of teams) {
    if (uuid(team.workspaceId))
      options.push({ id: workspaceChoiceId(team.workspaceId), workspaceId: team.workspaceId, name: team.name, uri: team.uri });
  }
  for (const record of records) {
    if (options.some(option => option.uri === record.uri) ||
      listed.some(card => standsForProject(card, record.uri, null))) continue;
    options.push({ id: record.uri, uri: record.uri, name: record.name, project: record });
  }
  const [picked, setPicked] = useState(() => projectUri && kept?.projectUri === projectUri ? kept.picked : undefined);
  function choose(next: string) {
    if (projectUri) kept = { projectUri, picked: next };
    setPicked(next);
  }
  const initial = browsing ? NO_INITIATIVE : workspaceId !== null ? workspaceChoiceId(workspaceId) : draft.id;
  const selected = picked ?? initial;
  // A workspace URL can arrive before the account list. The workspace adapter verifies access itself.
  const teamId = options.find(option => option.id === selected)?.workspaceId ??
    (picked === undefined && !browsing ? workspaceId : null);
  const workspace = useWorkspaceFunding(teamId);
  const team = workspace.state === "ready" ? workspace.card : undefined;
  if (teamId !== null && !options.some(option => option.id === selected))
    options.push({ id: selected, name: team?.confirmed?.name || "Team workspace", workspaceId: teamId });
  const choice = options.find(option => option.id === selected);
  const self = !!projectUri && choice?.uri === projectUri;
  const project = useProjectComparison(self ? undefined : choice?.project, !!projectUri);
  const card = self ? undefined : choice?.card ?? team ?? project?.card;
  const loading = !ready || (!choice && !!social?.loading) || workspace.state === "loading" || (!!choice?.project && !self && !project);
  let problem = project?.problem;
  if (workspace.state === "unavailable") problem = workspace.message;
  else if (self) problem = "This is your initiative. Choose another one to compare.";
  else if (project?.listing && project.listing.status !== "found") problem = "No public listings are available for this project.";
  else if (picked && picked !== NO_INITIATIVE && !choice) problem = "That initiative is no longer available.";
  else if (!options.length && social?.problem) problem = "Weave couldn’t check your Certified projects.";
  return {
    options, choice, choose, card, loading, problem,
    value: choice?.id ?? (selected === NO_INITIATIVE ? NO_INITIATIVE : ""),
    published: project?.listing?.status === "found" ? project.listing.initiative : undefined,
    canEdit: ready && !!card?.confirmed && choice?.card === draft,
    empty: !options.length && ready && !social?.loading && !problem,
  };
}

export type Comparison = ReturnType<typeof useComparison>;
