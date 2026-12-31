import { EXIT } from "../contracts.ts";
import type { Tool } from "../tool.ts";

const main: Tool = (_argv, io) => {
  io.err("overrides: not implemented yet\n");
  return Promise.resolve(EXIT.usage);
};

export { main };
