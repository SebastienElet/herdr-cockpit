# herdr-cockpit

Engine behind the Herdr App `cockpit` panel: collects assigned tickets and
requested reviews (GitHub, Bitbucket, Linear), plans launches within caps,
supervises Herdr Core agents and publishes a read-only `state.json`.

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
