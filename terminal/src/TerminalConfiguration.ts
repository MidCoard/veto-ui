import { resolve } from "node:path";
import {
  backendOrigin,
  localBackend,
  type TerminalDefaults,
} from "./BackendProfile";

/** Workspace follows the launch directory; CLI overrides are never saved. */
export function launchOptions(
  defaults: TerminalDefaults,
  args: { address?: string; workspace?: string; debug?: boolean },
  cwd: string,
) {
  const address = backendOrigin(args.address ?? defaults.address);
  return {
    address,
    workspace: localBackend(address)
      ? resolve(cwd, args.workspace || cwd)
      : args.workspace || cwd,
    debug: args.debug ?? false,
  };
}
