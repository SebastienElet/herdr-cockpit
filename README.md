# herdr-cockpit

Engine behind the Herdr App `cockpit` panel: collects assigned tickets and
requested reviews (GitHub, Bitbucket, Linear), plans launches within caps,
supervises Herdr Core agents and publishes a read-only `state.json`.

Targets macOS ARM64. Bun runs the sources; releases are a standalone binary
built with `bun build --compile`.

```sh
bun install --frozen-lockfile
bun test
bun run build && ./dist/herdr-cockpit --version
```

Design and roadmap: [SebastienElet/dotfiles#1080](https://github.com/SebastienElet/dotfiles/issues/1080).
