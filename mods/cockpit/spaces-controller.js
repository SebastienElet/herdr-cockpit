import * as herdr from "herdr";
import { resolveSpaceLocations } from "./spaces-model.js";
import { msg } from "./i18n.js";

const FALLBACK_MS = 60_000;
const AT_ONCE = 6;
const NEW_SPACE_GRACE_MS = 1_500;
const ORDER_RETRY_MS = 1_000;

export const PALETTE = [
  ["ansi6", "Cyan"],
  ["ansi3", "Yellow"],
  ["ansi4", "Blue"],
  ["ansi5", "Magenta"],
  ["ansi2", "Green"],
  ["ansi1", "Red"],
];
export const DEFAULT_COLOR = PALETTE[0][0];

export const STRONG_COLORS = {
  ansi1: "#c24f84",
  ansi2: "#2f8f55",
  ansi3: "#c8653a",
  ansi4: "#3f74d9",
  ansi5: "#7461e0",
  ansi6: "#1b8a7e",
};

const baseName = (path) => path.replace(/\/+$/, "").split("/").pop();

const repoNameFromCommon = (common) => {
  if (common.endsWith("/.git")) return baseName(common.slice(0, -5));
  const own = baseName(common);
  return own === ".bare"
    ? baseName(common.slice(0, -own.length - 1))
    : own.replace(/\.git$/, "");
};

async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const values = [];
  for (const entry of done) {
    if (entry.status === "rejected") throw entry.reason;
    values.push(entry.value);
  }
  return values;
}

function safeStorageGet(key) {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key, value) {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(key, value);
  } catch {
    return;
  }
}

export function readSpaceMarksOption() {
  try {
    const opts =
      typeof herdr.layoutOptions === "function" ? herdr.layoutOptions() : null;
    return typeof opts?.space_marks === "string" ? opts.space_marks : "neutral";
  } catch {
    return "neutral";
  }
}

export function colorFill(t, color) {
  return typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)
    ? color
    : (t[color ?? DEFAULT_COLOR] ?? t[DEFAULT_COLOR] ?? t.dim);
}

export function markFill(t, color, mode = readSpaceMarksOption()) {
  if (mode === "neutral") return t.dim;
  if (mode === "letter") {
    return STRONG_COLORS[color ?? DEFAULT_COLOR] || colorFill(t, color);
  }
  return colorFill(t, color);
}

export async function coreMachines() {
  if (typeof herdr.hc !== "function") return null;
  const result = await herdr.hc(["machine", "ls", "--json"]);
  if (result?.code !== 0) return null;
  const parsed = JSON.parse(result.stdout);
  return (parsed.machines ?? []).filter((machine) => !machine.temporary);
}

export class SpaceController {
  constructor(cx, persist = false) {
    this.persist = persist;
    this.closed = false;
    this.git = {};
    this.checked = {};
    this.unsure = new Set();
    this.pending = new Set();
    this.refreshing = false;
    this.busy = {};
    this.ready = {};
    this.at = {};
    this.watching = new Map();
    this.shown = new Set(
      (typeof herdr.spaces === "function" ? (herdr.spaces() ?? []) : []).map(
        (space) => space.id,
      ),
    );
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.justDragged = false;
    this.hoveredRowId = null;
    this.activeAt = -1;
    this.ordering = null;
    this.machines = [];
    this.machinesLoaded = false;
    this.copiedLogin = null;
    this.timers = [];

    try {
      const rawReconnecting = JSON.parse(
        safeStorageGet("machines.reconnecting") ?? "{}",
      );
      this.reconnecting =
        rawReconnecting &&
        typeof rawReconnecting === "object" &&
        !Array.isArray(rawReconnecting)
          ? rawReconnecting
          : {};
      for (const state of Object.values(this.reconnecting)) {
        if (state && typeof state === "object") state.busy = false;
      }
    } catch {
      this.reconnecting = {};
    }
    try {
      const rawFolded = JSON.parse(safeStorageGet("machines.folded") ?? "[]");
      this.folded = new Set(Array.isArray(rawFolded) ? rawFolded : []);
    } catch {
      this.folded = new Set();
    }

    if (typeof herdr.checking === "function" && herdr.checking()) return;
    this.refreshMachines(cx);
    if (cx?.timer?.every) {
      this.timers.push(
        cx.timer.every(15_000, (nextCx) => {
          if (!this.closed && herdr.window?.()?.visible) {
            this.refreshMachines(nextCx);
          }
        }),
      );
      this.timers.push(
        cx.timer.every(250, (nextCx) => {
          if (!this.closed && herdr.window?.()?.visible) this.checkNew(nextCx);
        }),
      );
    }
  }

  close() {
    this.closed = true;
    for (const timer of this.timers) {
      try {
        timer?.cancel?.();
      } catch {
        continue;
      }
    }
    this.timers = [];
    for (const pending of this.watching.values()) {
      try {
        pending?.cancel?.();
      } catch {
        continue;
      }
    }
    this.watching.clear();
  }

  save(key, value) {
    if (this.persist) safeStorageSet(key, JSON.stringify(value));
  }

  safePanes() {
    try {
      return typeof herdr.panes === "function" ? (herdr.panes() ?? []) : [];
    } catch {
      return [];
    }
  }

  safeMachines() {
    try {
      return typeof herdr.machines === "function"
        ? (herdr.machines() ?? [])
        : [];
    } catch {
      return [];
    }
  }

  safeHome() {
    try {
      return typeof herdr.home === "function" ? herdr.home() : null;
    } catch {
      return null;
    }
  }

  checkNew(cx) {
    if (this.closed) return;
    const now = Date.now();
    const sp = typeof herdr.spaces === "function" ? (herdr.spaces() ?? []) : [];
    const ms = this.safeMachines();
    for (const space of sp) {
      if (!this.shown.has(space.id)) this.born[space.id] ??= now;
    }
    const due = this.due(now, sp, this.safePanes(), ms);
    if (due.size > 0) this.refreshGit(due, cx);
    if (
      sp.some((space) => !this.shown.has(space.id)) ||
      this.orderingDue(now, ms)
    ) {
      cx?.notify?.();
    }
  }

  due(now, sp, ps, ms) {
    const { locations, spaceByTab } = resolveSpaceLocations(
      sp,
      ps,
      this.safeHome(),
    );
    const at = Object.fromEntries(
      sp.map((space, index) => [space.id, locations[index].key]),
    );
    const placeByKey = new Map();
    for (const loc of locations) {
      if (loc.cwd) placeByKey.set(loc.key, loc.machine);
    }
    const keys = new Set(placeByKey.keys());
    for (const key of Object.keys(this.git)) {
      if (!keys.has(key)) {
        delete this.git[key];
        delete this.checked[key];
        this.unsure.delete(key);
      }
    }
    const repos = new Set(
      Object.values(this.git)
        .filter(Boolean)
        .map((info) => info.repo),
    );
    for (const [repo, pending] of this.watching) {
      if (!repos.has(JSON.stringify([null, repo]))) {
        this.watching.delete(repo);
        pending?.cancel?.();
      }
    }
    const due = new Set([...keys].filter((key) => !(key in this.git)));
    for (const [id, key] of Object.entries(at)) {
      if (this.at[id] && this.at[id] !== key && keys.has(key)) due.add(key);
    }
    this.at = at;

    const busy = {};
    for (const pane of ps) {
      const spaceId = spaceByTab.get(pane?.tab);
      if (!pane?.terminal || !spaceId) continue;
      busy[pane.pane] =
        pane.status === "working" ||
        !(pane.program?.shell || pane.program?.agent);
      if (this.busy[pane.pane] && !busy[pane.pane]) {
        for (const repoKey of this.sameRepo(at[spaceId], keys)) {
          due.add(repoKey);
        }
      }
    }
    this.busy = busy;

    const returned = new Set();
    for (const machine of ms) {
      const ready = machine.layout === "ready";
      if (ready && this.ready[machine.name] === false) {
        returned.add(machine.name);
      }
      this.ready[machine.name] = ready;
    }

    const active = Boolean(herdr.window?.()?.active);
    for (const [key, machine] of placeByKey) {
      if (returned.has(machine)) due.add(key);
      if (
        active &&
        (this.git[key] || this.unsure.has(key)) &&
        !this.folded.has(machine) &&
        now - (this.checked[key] ?? 0) > FALLBACK_MS
      ) {
        due.add(key);
      }
    }
    return due;
  }

  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [
      key,
      ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : []),
    ];
  }

  refreshMachines(cx) {
    if (this.closed || !cx?.spawn) return;
    cx.spawn(async (nextCx) => {
      try {
        const known = await coreMachines();
        if (this.closed) return;
        if (known) {
          this.machines = known;
          this.machinesLoaded = true;
          let repaired = false;
          for (const machine of known) {
            if (
              machine.state !== "connected" ||
              !Object.hasOwn(this.reconnecting, machine.name)
            ) {
              continue;
            }
            if (this.reconnecting[machine.name]?.busy) continue;
            delete this.reconnecting[machine.name];
            repaired = true;
          }
          if (repaired) this.save("machines.reconnecting", this.reconnecting);
        }
      } catch {
        if (this.closed) return;
      }
      if (!this.closed) nextCx?.notify?.();
    });
  }

  rebuilt(machine) {
    return (
      machine?.state === "unreachable" &&
      /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "")
    );
  }

  reconnect(machine, locale, cx) {
    const name = machine?.name;
    if (!name || this.reconnecting[name]?.busy) return;
    const state = (this.reconnecting[name] ??= { machine, removed: false });
    state.busy = true;
    state.error = null;
    this.save("machines.reconnecting", this.reconnecting);
    cx?.notify?.();
    cx?.spawn?.(async (nextCx) => {
      try {
        const ask = async (args) => {
          const r = await herdr.hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try {
              error = JSON.parse(r.stdout || r.stderr).error?.message;
            } catch {
              error = undefined;
            }
            throw new Error(
              error ||
                r.stderr ||
                r.stdout ||
                msg(locale, "spaces.connectFailed"),
            );
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          this.save("machines.reconnecting", this.reconnecting);
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        this.save("machines.folded", [...this.folded]);
        delete this.reconnecting[name];
      } catch (err) {
        state.error = String(err?.message ?? err);
        state.busy = false;
      }
      this.save("machines.reconnecting", this.reconnecting);
      this.refreshMachines(nextCx);
      if (!this.closed) nextCx?.notify?.();
    });
  }

  refreshGit(keys, cx) {
    for (const key of keys) this.pending.add(key);
    if (this.refreshing || this.closed || !cx?.spawn) return;
    this.refreshing = true;
    cx.spawn(async (nextCx) => {
      while (this.pending.size > 0 && !this.closed) {
        const batch = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(
          Array.from({ length: Math.min(AT_ONCE, batch.length) }, async () => {
            while (next < batch.length && !this.closed) {
              await this.check(batch[next++], nextCx);
            }
          }),
        );
      }
      this.refreshing = false;
      if (!this.closed) nextCx?.notify?.();
    });
  }

  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      const [topRes, commonRes] = await both(
        herdr.exec(
          "git",
          ["rev-parse", "--path-format=absolute", "--show-toplevel"],
          {
            cwd,
            on,
          },
        ),
        herdr.exec(
          "git",
          ["rev-parse", "--path-format=absolute", "--git-common-dir"],
          {
            cwd,
            on,
          },
        ),
      );
      if (topRes.code !== 0 || commonRes.code !== 0) {
        const stderr = topRes.code !== 0 ? topRes.stderr : commonRes.stderr;
        if (!/not a git repository/i.test(stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else {
          this.git[key] = null;
        }
        return;
      }
      const top = topRes.stdout.replace(/\n$/, "");
      const repo = commonRes.stdout.replace(/\n$/, "");
      const [branchRes, countsRes] = await both(
        herdr.exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        herdr.exec(
          "git",
          ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"],
          { cwd, on },
        ),
      );
      const name = repoNameFromCommon(repo);
      const [ahead, behind] =
        countsRes.code === 0
          ? countsRes.stdout.trim().split(/\s+/).map(Number)
          : [0, 0];
      this.git[key] = {
        ahead,
        behind,
        branch:
          branchRes.code === 0
            ? branchRes.stdout.trim().replace(/^refs\/heads\//, "")
            : null,
        linked: repo !== `${top}/.git`,
        name,
        repo: JSON.stringify([on, repo]),
        top,
      };
      if (!on) this.watch(repo, cx);
    } catch {
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (
      this.watching.has(repo) ||
      this.closed ||
      typeof herdr.watchFolder !== "function"
    ) {
      return;
    }
    const pending = herdr.watchFolder(repo);
    this.watching.set(repo, pending);
    cx?.spawn?.(async (nextCx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.closed || this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter(
            (key) => this.git[key]?.repo === mine,
          );
          if (keys.length === 0) break;
          this.refreshGit(keys, nextCx);
          current = herdr.watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {
        if (this.closed) return;
      }
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  orderingDue(now, ms) {
    return Boolean(
      this.ordering &&
      now - this.ordering.at >= ORDER_RETRY_MS &&
      this.ordering.machines.every((name) =>
        ms.some((m) => m.name === name && m.layout === "ready"),
      ),
    );
  }

  syncSpaceOrder(sp, ps, ms) {
    const { locations } = resolveSpaceLocations(sp, ps, this.safeHome());
    const now = Date.now();
    const list = sp.map((space, index) => {
      const key = locations[index].key;
      if (
        !this.shown.has(space.id) &&
        (key in this.git ||
          now - (this.born[space.id] ??= now) > NEW_SPACE_GRACE_MS)
      ) {
        this.shown.add(space.id);
      }
      return { g: this.git[key] ?? null, i: index, w: space };
    });
    const mains = new Set(
      list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo),
    );
    const nested = (r) => Boolean(r.g?.linked && mains.has(r.g.repo));
    const worktrees = new Map();
    for (const r of list) {
      if (!nested(r)) continue;
      if (!worktrees.has(r.g.repo)) worktrees.set(r.g.repo, []);
      worktrees.get(r.g.repo).push(r);
    }
    const out = [];
    const placed = new Set();
    for (const r of list) {
      if (nested(r)) continue;
      out.push(r);
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      for (const kid of worktrees.get(r.g.repo) ?? []) out.push(kid);
    }

    const order = sp.map((space) => space.id);
    const target = out.map((entry) => entry.w.id);
    const key = JSON.stringify([order, target, ms]);
    if (order.every((id, index) => id === target[index])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(now, ms)) {
      const moved = new Set();
      this.ordering = { at: now, key, machines: [] };
      for (let i = 0; i < out.length; i += 1) {
        const from = order.indexOf(out[i].w.id);
        if (from === i || from === -1) continue;
        herdr.run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
  }

  assignColors(sp, ms) {
    const existing =
      typeof herdr.shared === "function"
        ? herdr.shared("space.colors")
        : undefined;
    const colors =
      existing && typeof existing === "object" ? { ...existing } : {};
    let changed = false;
    if (
      sp.length > 0 &&
      this.machinesLoaded &&
      ms.length > 0 &&
      ms.every((m) => m.layout === "ready") &&
      this.machines.every(
        (m) =>
          m.state === "connected" && ms.some((slot) => slot.name === m.name),
      )
    ) {
      const ids = new Set(sp.map((space) => space.id));
      for (const id of Object.keys(colors)) {
        if (ids.has(id)) continue;
        delete colors[id];
        changed = true;
      }
    }
    const counts = new Map(PALETTE.map(([token]) => [token, 0]));
    for (const color of Object.values(colors)) {
      if (counts.has(color)) counts.set(color, counts.get(color) + 1);
    }
    for (const space of sp) {
      if (colors[space.id] || space.name === "~") continue;
      let color = DEFAULT_COLOR;
      for (const [token, count] of counts) {
        if (count < counts.get(color)) color = token;
      }
      colors[space.id] = color;
      counts.set(color, counts.get(color) + 1);
      changed = true;
    }
    if (changed && typeof herdr.setShared === "function") {
      herdr.setShared("space.colors", colors);
    }
    return colors;
  }

  openSpaceMenu(spaceId) {
    if (!spaceId) return;
    herdr.openOverlay({
      height: 260,
      kind: "popup",
      mod: "sheet-side",
      props: { menu: "space", space: spaceId },
      width: 216,
    });
  }

  cancelDrag(cx) {
    if (this.pressed === null) return;
    this.pressed = null;
    this.over = null;
    cx?.notify?.();
  }
}
