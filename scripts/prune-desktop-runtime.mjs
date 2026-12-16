import { existsSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

// pnpm's legacy hoisted deployment can include workspace dev dependencies. Keep the actual runtime graph.
const root = realpathSync(process.argv[2]);
if (readFileSync(join(root, ".ion-runtime-stage"), "utf8") !== "ion desktop runtime\n")
  throw new Error("Not an ion runtime staging directory");
const manifest = (dir) => JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
const providerBinary = /^@anthropic-ai\/claude-agent-sdk-(darwin|linux|win32)-/;
const inside = (dir) => {
  const part = relative(root, dir);
  return part !== ".." && !part.startsWith(`..${sep}`);
};

function resolvePackage(from, name) {
  for (let dir = from; inside(dir); dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) {
      const resolved = realpathSync(candidate);
      if (!inside(resolved) || candidate !== resolved)
        throw new Error(`Nonportable runtime dependency: ${name}`);
      return resolved;
    }
  }
}

const keep = new Set([root]);
for (const dir of keep) {
  const spec = manifest(dir);
  const optional = spec.optionalDependencies ?? {};
  const deps = Object.keys({ ...spec.dependencies, ...spec.peerDependencies, ...optional });
  for (const name of deps) {
    // The adapter uses the user's installed Claude Code executable, not the SDK's optional copy.
    if (providerBinary.test(name) && Object.hasOwn(optional, name)) continue;
    const found = resolvePackage(dir, name);
    if (found) keep.add(found);
    else if (Object.hasOwn(spec.dependencies ?? {}, name) && !Object.hasOwn(optional, name))
      throw new Error(`Missing production dependency: ${name}`);
  }
}

function trimModules(parent) {
  if (!existsSync(parent)) return;
  for (const item of readdirSync(parent, { withFileTypes: true })) {
    const dir = join(parent, item.name);
    if (item.name.startsWith("@") && item.isDirectory()) trimModules(dir);
    else if (keep.has(dir)) trimModules(join(dir, "node_modules"));
    else rmSync(dir, { recursive: true, force: true });
  }
}
trimModules(join(root, "node_modules"));
// Keep native prebuilds and license files. No compiler runs in an installed desktop.
for (const file of readdirSync(root, { recursive: true, withFileTypes: true })) {
  if (!file.isFile()) continue;
  const path = join(file.parentPath, file.name);
  if (
    /\.(?:map|d\.[cm]?ts|tsbuildinfo)$/.test(file.name) ||
    (/\.test\.js$/.test(file.name) && path.includes("/dist/"))
  )
    rmSync(path);
}
for (const dir of keep) {
  const name = manifest(dir).name;
  if (name === "better-sqlite3") rmSync(join(dir, "deps", "sqlite3"), { recursive: true, force: true });
  if (name?.startsWith("@ion/")) rmSync(join(dir, "src"), { recursive: true, force: true });
}
rmSync(join(root, ".ion-runtime-stage"));
