import type { Ci } from "../contracts.ts";

const SEVERITY: readonly Ci[] = ["fail", "pending", "unknown", "pass"];

function worstCi(outcomes: readonly Ci[]): Ci {
  if (outcomes.length === 0) {
    return "none";
  }
  return SEVERITY.find((ci) => outcomes.includes(ci)) ?? "unknown";
}

export { worstCi };
