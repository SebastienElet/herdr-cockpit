import type { Tool } from "./tool.ts";
import { main as dev } from "./dev/main.ts";
import { main as install } from "./install/main.ts";
import { main as issues } from "./issues/main.ts";
import { liveSources } from "./sources.ts";
import { main as overrides } from "./overrides/main.ts";
import { main as reviews } from "./reviews/main.ts";
import { tick } from "./tick/main.ts";
import { main as wt } from "./wt/main.ts";

const TOOLS: Readonly<Record<string, Tool>> = {
  "cockpit-config": overrides,
  "cockpit-tick": tick(liveSources),
  dev,
  install,
  "issues-cli": issues,
  "reviews-cli": reviews,
  wt,
};

export { TOOLS };
