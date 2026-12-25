---
name: ship-change
description: Validate and commit Funding Commons or Weave changes, or push, open a pull request and carry it to merged in develop when asked. Use for explicit commit, publication or readiness requests; ordinary coding does not authorize Git publication.
---

# Commit and publish changes

Use the [root guide](../../../AGENTS.md) and the user's authorized scope. Finish only
the requested stage: a commit request ends with a verified local commit, and a
pull request request into `develop` ends with it merged there, as
[Merge into develop](#merge-into-develop) sets out. A readiness question or dry run
performs checks without changing Git. Do not ask again for actions the user has
already authorized. A merge into `main`, deployment, remote schema changes and
messages to other people need their own authorization.

## Establish ownership and Git context

Inspect the current branch, `git status --short`, the staged diff and the task's
paths. Before publishing, verify the remote, any existing pull request and its base
and head. Use the pull request's base when there is one; otherwise check the
remote's default branch. Work for the platform plan targets `docs/tend-platform-plan`
until that branch merges, and stacked pull requests target the previous step's branch.

In a shared checkout, coordinate staging and commit timing with the other session.
Leave its files and index entries alone. A dirty tree outside the task's paths does
not by itself block a bounded commit. Name a new branch for the harness and the
work, such as `claude/<topic>` or `codex/<topic>`; the catalog routines use `codex/`.

## Validate the actual change

Inspect the complete proposed diff, including new files, and run what the
[check ladder](../../../AGENTS.md#checks) names for it. Before a push, run the
ladder's "Before push" row, which is what CI runs.
Documentation and guidance changes need their links, referenced commands and skill
metadata checked, not the application suites.

Validate a self-contained snapshot when unrelated working changes could hide a
missing file. Label working-copy proof honestly and record unresolved checks; a
failed required check blocks a completion claim.

## Make the bounded commit

Stage exact task paths, never `git add -A` or `git add .`, then inspect the whole
cached diff and run `git diff --cached --check`. Exclude credentials, private
records, local build output and unrelated changes. Keep the `.agents/skills`
symlink and its canonical `.claude/skills` files. Commit `bun.lock` with any
manifest change.

Use `type(scope): description` in the imperative mood, under 72 characters, with
no trailing period. Scopes in use: `platform`, `design`, `agent`, `client`.
`docs(agent)` fits guidance and skills. After committing, check that the commit
holds the task's files and that other sessions' changes are untouched. Do not
amend published commits, rewrite history or force-push to get around a conflict.

## Publish only when asked

Push the verified branch normally and open the pull request with a conventional
title under 70 characters: ready for review into `develop`, and as a draft into any
other base. Catalog routine pull requests stay drafts for a person, and carry the
`automated/codex` label; others need none. Keep the body to behavior, reasons,
verification results, limits and anything that needs a person, and use a body file
for multiline text. Name each new dependency and why it is needed.

Verify the published pull request's head SHA, then read CI for that exact revision.
Report pending or failed CI, and skipped or failed preview deployments, separately
from local checks. The live project's Ignored Build Step cancels every branch except
`codex/funding-commons-demo`, `main` included, by design; record it as skipped and
do not change deployment settings to clear it. A merge to `main` does not publish
the live site, as the [root guide](../../../AGENTS.md#essential-rules) explains.

## Merge into develop

A pull request into `develop` is carried to merged, in this order. Do not turn on
auto-merge first: the checks finish before the review arrives.

1. Wait for the checks on the current head, in the shell and under a timeout. No
   checks at all is unknown, not green. Read a failing log, fix the cause with
   focused proof and push; after three rounds, stop and report.
2. Wait for Codex's review of the current head. It comes a few minutes after the
   checks. If it fails or never arrives, say so instead of treating it as passed.
3. Answer every review thread: fix it, or reply with evidence, then resolve it. A
   fix is a new push, so the checks and the review start again.
4. Merge with a merge commit, then confirm the merge commit is on `develop`.

Stop before merging, and say why, when the change touches a critical path in
[.agents/merge-policy.json](../../../.agents/merge-policy.json), when the pull
request changes that policy or the hooks, or when the base is not `develop`. A merge
into `main` happens only on the person's request for that pull request.

Finish with the commit SHA, branch, scope, proof and the push, pull request or merge
result. Keep local commit success, CI status and deployment status distinct.
