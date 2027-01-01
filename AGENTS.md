# herdr-cockpit — Agent Instructions

Canonical repository instructions for coding agents working on `herdr-cockpit`.
`CLAUDE.md` is a minimal adapter pointing here.

## Purpose & Philosophy

`herdr-cockpit` is the engine behind the Herdr App `cockpit` panel. It exists
to orchestrate parallel coding agents across personal and work repositories
without collapsing everything into a single unreadable chat thread.

Keep the design simple. Reject speculative complexity (for example, weighted
schedulers or elaborate safeguard layers) when a simple cap or forge setting
solves the problem.

### Operating Context

- **Mixed repositories.** Work repositories may require team reviews and handle
  high review volume; personal or low-risk repositories may optimize for fast
  iteration (including opt-in auto-merge). Per-repo configuration must keep
  these policies independent.
- **Override-first autopilot.** Automation handles steady-state flow, but the
  human must always be able to pause auto mode, promote an urgent item, or
  launch and manage runs manually when priorities change.
- **No hidden automation.** Every automatic launch, skip, hold, closure, or
  cleanup must be visible and explainable so bugs and specification gaps are
  easy to diagnose.

## Architectural Boundaries

- **Forge as source of truth.** Workflow state comes from GitHub, Bitbucket,
  and Linear. Only infer local progress from observable signals (a live agent
  or an open PR) where a forge lacks native status (such as GitHub Issues). Do
  not build a parallel local workflow state machine disconnected from the forge.
- **Trigger, not methodology.** `herdr-cockpit` schedules runs, prepares
  worktrees, and supervises terminals. Development rules, review methods, and
  durable project knowledge belong in user and repository harnesses—never
  duplicated into cockpit logic or a separate agent memory store.
- **Logic in the engine, thin UI.** Planning, lifecycle rules, statuses, and
  actionable states live in `herdr-cockpit` (`state.json` and CLIs). Herdr App
  renders `state.json` and invokes cockpit CLIs without reimplementing rules.
- **Permissions in the forge, anti-runaway in the cockpit.** Rely on forge
  permissions and branch protections for access control and merge safety. Keep
  cockpit guards focused on preventing runaway loops or spam (caps, explicit
  opt-in flags).

## Scheduling & Lifecycle Invariants

- **Finish before starting.** Reviews and PR fixes outrank new tickets; do not
  pile up unmerged code while open PRs need attention.
- **Oldest first.** Within the same priority rank, prefer older items (`since`)
  over newer ones.
- **Protect local machine stability.** Concurrency caps (`max_active`) exist to
  avoid CPU contention, test timeouts, and flaky builds on the developer's Mac.
- **Ephemeral worktrees.** Local worktrees are disposable once work is pushed
  to a PR; keeping stale checkouts wastes disk space and risks acting on
  rejected branches. Follow-up fixes recreate a worktree when needed.
- **Continuous harness improvement.** Human interventions and post-PR fix
  cycles are feedback signals pointing to upstream spec or harness gaps; keep
  audit data structured enough to feed that loop.

## Non-Goals

- Upstream product discovery, specification, or issue authoring.
- A single conversational meta-agent orchestrating sub-agents in one chat.
- A standalone persistent agent memory system.
- Duplicating forge permission models inside the cockpit.

## Repository Conventions

- **Language.** This repository is public: write code, comments (when strictly
  needed), docs, issues, PRs, and new user-facing copy in English. Keep
  machine-readable codes in `state.json` so UIs can localize by system locale.
- **Verification.** Run all repository checks before opening or updating a PR:
  `bun run format:check`, `bun run lint`, `bun run typecheck`, `bun test`, and
  `bun run build`.
