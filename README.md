# herdr-cockpit

Engine behind the Herdr App `cockpit` panel: collects assigned tickets and
requested reviews (GitHub, Bitbucket, Linear), plans launches within caps,
supervises Herdr Core agents and publishes a read-only `state.json`.

## Why herdr-cockpit exists

Running coding agents in parallel breaks down quickly when work is buried in
one long chat thread or scattered across terminals, pull requests, and issue
trackers. `herdr-cockpit` runs routine ticket and review flow on autopilot
while giving you a per-project view of what is active, queued, or waiting on
your input.

### Design principles

- **Override-first autopilot.** Automation handles steady-state work; you can
  always pause it, promote an urgent item, or launch manually when priorities
  shift.
- **No hidden automation.** Every automatic launch, hold, or closure should
  remain visible and explainable so bugs and spec gaps surface immediately.
- **Finish before starting.** Reviews and PR fixes outrank new tickets, and
  older tickets go first. Concurrency caps protect local CPU and test/build
  stability rather than maximizing parallel runs.
- **Forge as source of truth.** Workflow state comes from GitHub, Bitbucket,
  and Linear, completed only by observable local signals (a live agent or open
  PR). Permissions and merge gates belong in the forge; the cockpit only
  enforces anti-runaway caps.
- **Trigger, not methodology.** The cockpit schedules runs and tracks their
  lifecycle. Engineering rules and durable project knowledge live in your user
  and repository harnesses, not in a separate agent memory.
- **Ephemeral worktrees, harness feedback.** Local worktrees are disposable
  once code is pushed to a PR, and recreated only if follow-up fixes arrive.
  Human blocks and post-PR fixes act as signals to strengthen your harness.

### Non-goals

- Upstream product discovery, specification, or issue authoring.
- A single conversational meta-agent orchestrating sub-agents in one chat.
- Duplicating forge permissions or maintaining a standalone agent memory store.

## Install and configuration

Targets macOS ARM64. One standalone binary built with `bun build --compile`;
it runs as `reviews-cli`, `issues-cli`, `cockpit-tick` or `cockpit-config`
when invoked under that name, or as `herdr-cockpit <tool>`.

```sh
brew install sebastienelet/tap/herdr-cockpit
cockpit-tick once --read-only --json
```

`~/.config/herdr-cockpit/config.toml` (`0600`) is never written by the tools;
`cockpit-config` stores UI overrides in `~/.local/state/herdr-cockpit/registry.sqlite`.

```toml
paused = true
max_active = 3

[repos."owner/name"]
checkout = "~/Code/name"
forge = "github"            # or "bitbucket"
tracker = "linear"          # or "github"
linear = { workspace = "slug", team = "KEY" }
public = false
trusted = true
max_active = 1
auto_tickets = false
auto_review = false
```

Development: `bun install --frozen-lockfile && bun test && bun run build`.
Releases: push a `v<package.json version>` tag. Design and roadmap:
[SebastienElet/dotfiles#1080](https://github.com/SebastienElet/dotfiles/issues/1080).
