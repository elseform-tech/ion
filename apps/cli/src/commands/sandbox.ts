import type { AllowedLine } from "@ion/schema";
import type { Command } from "commander";
import { withClient } from "../connect.js";
import { type Out, print } from "../output.js";
import { clean } from "../sanitize.js";

const VERB: Partial<Record<string, string>> = { write: "write", read: "read", exec: "start", mach: "use" };

type Line = AllowedLine & { project: string | null };

/** Every Always, numbered: its project, who, and what it allows, exactly. */
export function sandboxLines(lines: Line[]): string {
  if (!lines.length) return "Nothing allowed";
  return lines
    .map((l, i) => {
      const verb = VERB[l.op] ?? clean(l.op);
      return [String(i + 1), clean(l.project ?? "-"), clean(l.who), `${verb} ${clean(l.shown)}`].join("  ");
    })
    .join("\n");
}

/**
 * `ion sandbox` (commit review, 2026-11-29): what you let past ion's sandbox with Always, in every project, and taking
 * one back. Settings has no list (the user, 2026-11-29); a chat's side panel shows its own.
 */
export function sandboxCommands(program: Command, out: () => Out) {
  const s = program.command("sandbox").description("What you let past ion's sandbox (Always)");
  s.command("ls", { isDefault: true })
    .description("List them")
    .action(async () => {
      const lines = await withClient((c) => c.call("tools.sandboxAllowed", {}));
      print(out(), sandboxLines(lines), lines);
    });
  s.command("rm <n>")
    .description("Take one back")
    .action(async (n: string) => {
      await withClient(async (c) => {
        const l = (await c.call("tools.sandboxAllowed", {}))[Number(n) - 1];
        if (!l) throw new Error(`No ${n} in ion sandbox`);
        await c.call("tools.keepInSandbox", { key: l.key, item: { op: l.op, target: l.target } });
      });
      print(out(), "Taken back", { ok: true });
    });
}
