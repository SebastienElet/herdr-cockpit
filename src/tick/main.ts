import type { Sources } from "./types.ts";
import type { Tool } from "../tool.ts";
import { dispatchTickAction } from "./dispatch.ts";
import { runOnce } from "./once.ts";

const ONCE_FLAGS = new Set(["--read-only", "--json"]);

function tick(sources: Sources): Tool {
  return (argv, io) => {
    const [verb = "", ...flags] = argv;
    if (verb === "once") {
      if (flags.some((item) => !ONCE_FLAGS.has(item))) {
        return dispatchTickAction("help", [], { io, sources });
      }
      return runOnce(
        {
          json: flags.includes("--json"),
          readOnly: flags.includes("--read-only"),
        },
        sources,
        io,
      );
    }
    return dispatchTickAction(verb, flags, { io, sources });
  };
}

export { tick };
