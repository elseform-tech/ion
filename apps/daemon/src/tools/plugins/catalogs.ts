import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SavedCatalog, SuggestedCatalog } from "@ion/schema";

/**
 * The catalogs you added in Settings → Tools → Plugins → Discover, kept as last read (`plugins.` names are ion's own:
 * install.ts), and a few well-known public ones ion suggests (the user, 2026-11-28): nothing is added until you click,
 * and ion doesn't vet them (no badge).
 */

/** Checked to exist with a `.claude-plugin/marketplace.json` (2026-11-29). */
export const SUGGESTED: SuggestedCatalog[] = [
  {
    name: "claude-plugins-official",
    source: "https://github.com/anthropics/claude-plugins-official.git",
    description: "Anthropic's directory of Claude Code plugins",
  },
  {
    name: "superpowers-marketplace",
    source: "https://github.com/obra/superpowers-marketplace.git",
    description: "Skills and workflows for planning, testing and debugging",
  },
];

export type Catalogs = {
  list(): SavedCatalog[];
  save(c: SavedCatalog): void;
  remove(source: string): boolean;
};

/** "github.com/a/b", "https://github.com/a/b.git" and "…/b/" are one catalog. */
export const sameSource = (a: string, b: string) => {
  const k = (s: string) =>
    s
      .trim()
      .replace(/^https?:\/\//, "")
      .replace(/\.git$|\/$/g, "")
      .toLowerCase();
  return k(a) === k(b);
};

export function catalogsOf(dir: string): Catalogs {
  const file = join(dir, "plugins.catalogs.json");
  const read = (): SavedCatalog[] => {
    try {
      const v = JSON.parse(readFileSync(file, "utf8")) as { catalogs?: SavedCatalog[] };
      return Array.isArray(v.catalogs) ? v.catalogs : [];
    } catch {
      return [];
    }
  };
  const write = (catalogs: SavedCatalog[]) => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ catalogs }, null, 2), { mode: 0o600 });
    renameSync(tmp, file);
  };
  return {
    list: read,
    save(c) {
      const all = read();
      const i = all.findIndex((x) => sameSource(x.source, c.source));
      write(i < 0 ? [...all, c] : all.map((x, j) => (j === i ? c : x)));
    },
    remove(source) {
      const all = read();
      const rest = all.filter((x) => !sameSource(x.source, source));
      if (rest.length === all.length || !existsSync(file)) return false;
      write(rest);
      return true;
    },
  };
}
