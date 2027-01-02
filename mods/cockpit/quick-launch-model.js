import { normalizeSearchText, shortRepo } from "./model.js";

export const QUICK_LAUNCH_OVERLAY_KEY = "cockpit-quick-launch";

export const QUICK_LAUNCH_AGENTS = [
  { id: "codex", label: "Codex" },
  { id: "agy", label: "Antigravity" },
];

export const QUICK_LAUNCH_MODES = ["main", "worktree"];

const WORKTREE_PATH_MARKER = "/.herdr/worktrees/";

function nonEmpty(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeFolder(folder, homeDir = null) {
  const raw = nonEmpty(folder);
  if (!raw) return null;
  let expanded = raw;
  const baseHome = nonEmpty(homeDir)?.replace(/\/+$/, "") ?? null;
  if (baseHome) {
    if (expanded === "~") expanded = baseHome;
    else if (expanded.startsWith("~/")) {
      expanded = `${baseHome}/${expanded.slice(2)}`;
    }
  }
  return expanded.length > 1 ? expanded.replace(/\/+$/, "") : expanded;
}

function folderBasename(folder) {
  const text = nonEmpty(folder);
  if (!text) return null;
  const trimmed = text.length > 1 ? text.replace(/\/+$/, "") : text;
  const slash = trimmed.lastIndexOf("/");
  return slash >= 0 ? nonEmpty(trimmed.slice(slash + 1)) : trimmed;
}

function isWorktreeFolder(folder) {
  return typeof folder === "string" && folder.includes(WORKTREE_PATH_MARKER);
}

function isHomeRoot(folder, homeDir) {
  const normHome = normalizeFolder(homeDir);
  return Boolean(normHome && folder && folder === normHome);
}

function normalizeProjectKey(name) {
  return normalizeSearchText(name).replace(/^\.+/, "");
}

export function isQuickLaunchMode(modProps) {
  return modProps?.mode === "quick-launch" || modProps?.view === "quick-launch";
}

function isRemoteTarget(target) {
  return Boolean(nonEmpty(target?.machine));
}

function findMatchingSpaceForRepo(spaces, repo, folder, seenSpaceIds) {
  const repoShort = normalizeProjectKey(shortRepo(repo));
  if (folder) {
    const byFolder = spaces.find(
      (space) =>
        !space.machine &&
        !seenSpaceIds.has(space.id) &&
        space.folder === folder,
    );
    if (byFolder) return byFolder;
  }
  return (
    spaces.find(
      (space) =>
        !space.machine &&
        !seenSpaceIds.has(space.id) &&
        !isWorktreeFolder(space.folder) &&
        (!folder || !space.folder) &&
        normalizeProjectKey(space.name) === repoShort,
    ) ?? null
  );
}

function findMatchingProject(projects, target, homeDir) {
  if (
    !Array.isArray(projects) ||
    projects.length === 0 ||
    !target ||
    isRemoteTarget(target)
  ) {
    return null;
  }
  const targetRepo = nonEmpty(target.repo);
  if (targetRepo) {
    const byRepo = projects.find((project) => project.repo === targetRepo);
    if (byRepo) return byRepo;
  }
  const targetSpaceId = nonEmpty(target.spaceId ?? target.space);
  if (targetSpaceId) {
    const bySpace = projects.find(
      (project) => project.spaceId === targetSpaceId,
    );
    if (bySpace) return bySpace;
  }
  const targetFolder = normalizeFolder(target.folder, homeDir);
  if (targetFolder) {
    const byFolder = projects.find(
      (project) => project.folder && project.folder === targetFolder,
    );
    if (byFolder) return byFolder;
  }
  const targetName = nonEmpty(target.name);
  if (targetName) {
    const targetKey = normalizeProjectKey(targetName);
    const byName = projects.find(
      (project) =>
        normalizeProjectKey(project.name) === targetKey &&
        (!targetRepo || !project.repo || project.repo === targetRepo) &&
        (!targetFolder || !project.folder || project.folder === targetFolder),
    );
    if (byName) return byName;
  }
  return null;
}

export function collectQuickLaunchProjects(input = {}) {
  const state = input?.state ?? null;
  const homeDir = nonEmpty(input?.homeDir);
  const rawSpaces = Array.isArray(input?.spaces) ? input.spaces : [];
  const normalizedSpaces = rawSpaces
    .filter((space) => space && typeof space.id === "string" && space.id)
    .map((space) => ({
      folder: normalizeFolder(space.folder, homeDir),
      id: space.id,
      machine: nonEmpty(space.machine),
      name:
        nonEmpty(space.name) ??
        folderBasename(space.folder) ??
        String(space.id),
    }));

  const projects = [];
  const seenFolders = new Set();
  const seenSpaceIds = new Set();
  const repoEntries = Object.entries(state?.capacity?.repos ?? {});
  repoEntries.sort(([left], [right]) =>
    shortRepo(left).localeCompare(shortRepo(right)),
  );

  for (const [repo, cap] of repoEntries) {
    const configFolder = normalizeFolder(cap?.checkout, homeDir);
    const matchedSpace = findMatchingSpaceForRepo(
      normalizedSpaces,
      repo,
      configFolder,
      seenSpaceIds,
    );
    const folder = configFolder ?? matchedSpace?.folder ?? null;
    if (folder) seenFolders.add(folder);
    if (matchedSpace) seenSpaceIds.add(matchedSpace.id);
    projects.push({
      detail: repo,
      folder,
      id: `repo:${repo}`,
      machine: null,
      name: shortRepo(repo),
      repo,
      source: "config",
      spaceId: matchedSpace?.id ?? null,
    });
  }

  const extraSpaces = [];
  for (const space of normalizedSpaces) {
    if (seenSpaceIds.has(space.id)) continue;
    if (space.machine) continue;
    if (!space.folder) continue;
    if (isWorktreeFolder(space.folder)) continue;
    if (space.name === "~" || isHomeRoot(space.folder, homeDir)) continue;
    if (seenFolders.has(space.folder)) continue;
    seenFolders.add(space.folder);
    seenSpaceIds.add(space.id);
    extraSpaces.push({
      detail: space.folder,
      folder: space.folder,
      id: `space:${space.id}`,
      machine: null,
      name: space.name,
      repo: null,
      source: "space",
      spaceId: space.id,
    });
  }
  extraSpaces.sort((left, right) => left.name.localeCompare(right.name));
  projects.push(...extraSpaces);

  const initialTarget = input?.initialTarget ?? null;
  if (initialTarget && !isRemoteTarget(initialTarget)) {
    const matched = findMatchingProject(projects, initialTarget, homeDir);
    if (!matched) {
      const targetRepo = nonEmpty(initialTarget.repo);
      const targetFolder = normalizeFolder(initialTarget.folder, homeDir);
      const targetSpaceId = nonEmpty(
        initialTarget.spaceId ?? initialTarget.space,
      );
      if (targetRepo || targetFolder) {
        const name =
          nonEmpty(initialTarget.name) ??
          (targetRepo ? shortRepo(targetRepo) : folderBasename(targetFolder)) ??
          "project";
        projects.unshift({
          detail: targetRepo ?? targetFolder,
          folder: targetFolder,
          id: targetRepo
            ? `repo:${targetRepo}`
            : targetSpaceId
              ? `space:${targetSpaceId}`
              : `folder:${targetFolder}`,
          machine: null,
          name,
          repo: targetRepo,
          source: "initial",
          spaceId: targetSpaceId,
        });
      }
    }
  }

  return projects;
}

export function resolveInitialProjectId(projects, options = {}) {
  const list = Array.isArray(projects) ? projects : [];
  if (list.length === 0) return null;
  const homeDir = nonEmpty(options?.homeDir);
  const initialTarget = options?.initialTarget ?? null;
  if (initialTarget && !isRemoteTarget(initialTarget)) {
    const matched = findMatchingProject(list, initialTarget, homeDir);
    if (matched) return matched.id;
  }
  const focusedSpaceId =
    nonEmpty(options?.focused?.space) ??
    (Array.isArray(options?.spaces)
      ? nonEmpty(options.spaces.find((space) => space && space.active)?.id)
      : null);
  if (focusedSpaceId) {
    const bySpace = list.find((project) => project.spaceId === focusedSpaceId);
    if (bySpace) return bySpace.id;
    const focusedSpace = Array.isArray(options?.spaces)
      ? options.spaces.find((space) => space && space.id === focusedSpaceId)
      : null;
    if (focusedSpace && !isRemoteTarget(focusedSpace)) {
      const byFocused = findMatchingProject(
        list,
        { folder: focusedSpace.folder, name: focusedSpace.name },
        homeDir,
      );
      if (byFocused) return byFocused.id;
    }
  }
  return list[0].id;
}

export function filterQuickLaunchProjects(projects, query) {
  const list = Array.isArray(projects) ? projects : [];
  const normalized = normalizeSearchText(query);
  if (!normalized) return list;
  const tokens = normalized.split(" ");
  return list.filter((project) => {
    const haystack = normalizeSearchText(
      [project.name, project.repo, project.folder].filter(Boolean).join(" "),
    );
    return tokens.every((token) => haystack.includes(token));
  });
}

export function buildQuickLaunchArgs(spec) {
  const project = spec?.project ?? null;
  const agent =
    spec?.agent === "agy" ? "agy" : spec?.agent === "codex" ? "codex" : null;
  const mode =
    spec?.mode === "worktree"
      ? "worktree"
      : spec?.mode === "main"
        ? "main"
        : null;
  if (!project || !agent || !mode || isRemoteTarget(project)) return null;
  const repo = nonEmpty(project.repo);
  const folder = nonEmpty(project.folder);
  if (!repo && !folder) return null;

  const args = ["quick-launch"];
  if (repo) args.push("--repo", repo);
  if (folder) args.push("--folder", folder);
  args.push("--agent", agent, "--mode", mode);

  const branch = nonEmpty(spec?.branch);
  if (mode === "worktree" && branch) {
    args.push("--branch", branch);
  }
  const prompt = nonEmpty(spec?.prompt);
  if (prompt) {
    args.push("--prompt", prompt);
  }
  if (mode === "main") {
    const spaceId = nonEmpty(project.spaceId);
    if (spaceId) args.push("--space", spaceId);
    const label = nonEmpty(project.name);
    if (label) args.push("--label", label);
  }
  return args;
}

export function parseQuickLaunchOutput(stdout) {
  if (typeof stdout !== "string" || stdout.trim().length === 0) return null;
  try {
    const parsed = JSON.parse(stdout);
    if (!parsed || typeof parsed !== "object" || parsed.v !== 1) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function quickLaunchOverlaySpec(target = null, options = null) {
  const props = { mode: "quick-launch" };
  if (target && typeof target === "object" && !isRemoteTarget(target)) {
    const repo = nonEmpty(target.repo);
    const folder = nonEmpty(target.folder);
    const name = nonEmpty(target.name);
    const spaceId = nonEmpty(target.spaceId ?? target.space);
    if (repo) props.repo = repo;
    if (folder) props.folder = folder;
    if (name) props.name = name;
    if (spaceId) props.spaceId = spaceId;
  }
  const rawStateDir = nonEmpty(options?.stateDir);
  if (rawStateDir) {
    props.stateDir =
      rawStateDir.length > 1 ? rawStateDir.replace(/\/+$/, "") : rawStateDir;
  }
  return {
    height: 430,
    keep: false,
    key: QUICK_LAUNCH_OVERLAY_KEY,
    kind: /** @type {"dialog"} */ ("dialog"),
    mod: "cockpit",
    props,
    width: 460,
  };
}
