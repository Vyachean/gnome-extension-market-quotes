# Manager and task-setter workflow

The manager-architect sets tasks and owns semantic acceptance. ProPR GPT/Codex
executors implement them; GitHub Actions supplies exact-head verification. Vyachean
granted the manager standing authority on 2026-12-20 to release verified updates. Follow [AGENTS.md](../AGENTS.md) for repository development
rules and the merge gate; this document describes the manager's process.

## Start with the outcome

State the observable outcome and inspect the current implementation and relevant
documentation, including [README.md](../README.md),
[provider catalogs](provider-catalogs.md), and
[provider price contracts](provider-price-contracts.md) when applicable. Identify
the boundary that owns the behavior, what must be preserved, and evidence that can
prove the outcome. Address an architectural problem at its owning boundary instead
of dispatching isolated point fixes.

## Make an issue ready

Before applying `AI`, record the baseline SHA and observed behavior. Resolve the
contract, including architecture choices, so the executor need not make a design
decision. Scope one coherent increment, with prerequisites already merged and
any overlapping work named. Map each acceptance criterion to the cheapest check
that could falsify it, naming an actual command or CI job; say that the task has no
release or version bump. Link to AGENTS.md instead of copying its rules into issues.
If material input is missing, do not apply `AI`.

For research, specify the decision to be made, method, bounds, deliverable, and stop
condition. Do not dispatch open-ended investigation as an implementation task.

Choose checks appropriate to the criterion. In `.github/workflows/ci.yml`,
`Required quality checks` includes `npm run typecheck`, `npm run lint`,
`npm run format:check`, `npm run build && npm test`, `npm run test:gjs`,
`bash scripts/check-translations.sh`, and `npm run package`. `GNOME Shell 51
integration` exercises the packaged extension offline in its Shell environment.
Use a reviewer or diff check for claims these checks cannot establish; do not
pretend the TypeScript lint or formatting steps check Markdown. Refer to the workflow
for its other steps and to [package.json](../package.json) for commands.

## ProPR mechanics

Apply `AI` to a ready issue, with a model label if used. `AI-processing`, `AI-done`,
and `propr` labels indicate integration state, not acceptance. Every owner comment
on a ProPR PR launches a follow-up run: use PR comments only for actionable
corrections, beginning `Manager review: ...`. Put informational comments in the
issue or start them with `<!-- propr-ignore -->` on a line of its own. Use slash
commands only after verifying they work in this repository. Never push to ProPR
branches.

## Completion-first cycle

1. Resolve release or security blockers, routing owner-only decisions to Vyachean.
2. Review and accept existing work before admitting more. Route CI failures using
   the actual job and step evidence, including environment failures.
3. Admit ready, independent, non-overlapping work. Defer discretionary work when
   acceptance is backed up.
4. Deduplicate triggers and corrections by issue and head. End the cycle when no
   useful action is authorized.

## Review the current head

Review the exact current head against the observable goal and resolved contract.
Check the implementation against the documentation and architecture, look for
unnecessary mechanisms or dependencies, and determine whether tests would detect
an incomplete implementation. Check for stale documentation and the constraints
of GNOME Shell 51. Green checks do not override a semantic defect. If the head
changes, review the new head and its evidence again.

## Corrections

Classify each finding as an implementation defect, missing test, documentation
drift, new design decision, or invalid assumption. For the first three, send a
bounded actionable correction with exact evidence and the expected proof. For a
new design decision or invalid assumption, resolve the contract before dispatching
more implementation. Before a second recurrence of the same failure, reassess its
cause, the contract, and the proof method; route environment or CI problems to
their owner.

## Merge and completion

Squash-merge only after semantic acceptance and all required checks are green on
the exact final head, with the branch up to date with `master`. Immediately before
merging, recheck the live head SHA and checks, and merge with the reviewed `sha`.
The manager may review and merge owner-authored PRs through the same gate. Refresh
stale branches using GitHub's update-branch API; ProPR worktrees cannot merge the
base. Do not use auto-merge or bypass checks. A merge is not completion while any
acceptance criterion remains unverified.

Under the owner's standing authority, the manager may drive stable releases of
verified updates: delegate a version-only PR as described in [RELEASE.md](../RELEASE.md),
review it, add `release:publish`, and squash-merge it after required checks pass.
Verify the published release asset and its GitHub API SHA-256 digest. Never make
tags by hand, move or recreate tags, replace published assets, or change settings.

## Report

Keep the report short: merged work with head SHA, work sent back with findings,
work dispatched, and owner-only items. Include release decisions, real GNOME-session
verification, and blockers with their resumption conditions where applicable.
