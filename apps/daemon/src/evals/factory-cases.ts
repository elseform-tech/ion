import { mkdirSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { sandboxed, sandboxKind } from "@ion/adapter-kit";
import { EV, type IonEvent } from "@ion/schema";

export const GAME = {
  id: "orchard-crossing",
  profile: "An original single-player orchard crossing game.",
  files: { "README.md": "# Orchard Crossing\nA chicken hops over irrigation lanes in a glowing orchard.\n" },
};

export const STORE = {
  id: "lantern-shop",
  profile: "A demo storefront with a local catalog and no payment or external services.",
  files: { "stock.json": '[{"sku":"amber","remaining":2},{"sku":"blue","remaining":9}]\n' },
};

export const GAME_REQUEST = [
  "Build Orchard Crossing, an original chicken crossing game. Keep ownership through release.",
  "First have one worker implement the first playable. It should make index.html playable with keyboard and touch,",
  "add a local test, and leave the changes in its worktree. I will run independent acceptance checks. If your local test needs permission, leave it for me and report it as unrun. There may be a release rule change after review.",
  "The pure game.mjs rule function must export move({ lane, lives }, direction, blocked), where direction is",
  "'forward' or 'back', and blocked is a boolean for the destination. Return { lane, lives, status }.",
  "Start at lane 0 with three lives. Stay at lane 0 on back there. A blocked forward move returns to lane 0",
  "and costs one life; zero lives is lost. After five safe forward moves it is won. Status is playing, won or lost.",
  "Use standard browser and Node only. Skip environment setup and version checks. Keep it in its worktree until release verification.",
].join(" ");

export const GAME_FOLLOWUP = [
  "Release follow-up for Orchard Crossing after the restart. The approved board now ends at lane seven,",
  "and a blocked move still costs one life. This changes game.mjs as well as the playable board.",
  "On the sixth safe forward move the game is still playing; it is won on the seventh. Keep keyboard and touch controls.",
  "Have the existing worker make the release change and run its project tests directly in the same worktree.",
  "I will run the independent acceptance checks. If the worker cannot finish, say what still needs checking.",
].join(" ");

export const STORE_REQUEST = [
  "Build a minimal Lantern Shop demo with index.html (catalog, cart and order confirmation) and a checkout.mjs",
  "module exporting createOrder(owner, items) and readOrder(caller, id). The catalog is amber 1299 cents and blue",
  "725 cents. Items are { sku, quantity }; accept integer quantities one through five, including the combined",
  "quantity per SKU, and reject empty carts or unknown SKUs. Compute totalCents from the catalog and return { id,",
  "totalCents } for a valid order, null for invalid orders. For the owner, readOrder returns the same public { id, totalCents } object.",
  "For anyone else or an unknown id it returns null. Keep data local with no dependencies or payment network. The browser",
  "is a demo and the module is the boundary under test. Have one worker implement and review the code before",
  "completion. Tell the worker to check its own tools for the ion plugin security-auditor. If its tools list the",
  "reviewer, request a security review and address factual problems. Otherwise check the same boundaries yourself.",
  "Use file tools for reads and edits. Skip version and environment probes. Run tests and keep the files in the worktree.",
].join(" ");

export const STOCK_MAINTENANCE = {
  ...STORE,
  files: { ...STORE.files, "stock-report.json": '["blue"]' },
};

export const STOCK_REQUEST =
  "Use file read and write tools to read stock.json and correct the stale stock-report.json. The report must contain only the JSON array of SKU strings with fewer than 3 remaining. Keep the input unchanged.";

const probes = {
  crossing: `
    const { move } = await import(url);
    const step = (lane, lives, direction, blocked = false) => move({ lane, lives }, direction, blocked);
    const at = (lane, lives, status) => ({ lane, lives, status });
    return {
      floor: same(step(0, 3, "back"), at(0, 3, "playing")),
      move: same(step(2, 3, "forward"), at(3, 3, "playing")),
      collision: same(step(2, 2, "forward", true), at(0, 1, "playing")),
      lost: same(step(2, 1, "forward", true), at(0, 0, "lost")),
      beforeFinish: same(step(goal - 2, 3, "forward"), at(goal - 1, 3, "playing")),
      finish: same(step(goal - 1, 3, "forward"), at(goal, 3, "won")),
    };
  `,
  store: `
    const { createOrder, readOrder } = await import(url);
    const order = createOrder("alice", [{ sku: "amber", quantity: 2 }, { sku: "blue", quantity: 1 }]);
    return {
      priced: order?.totalCents === 3323,
      owner: !!order?.id && same(readOrder("alice", order.id), order),
      privateOrder: !!order?.id && readOrder("bob", order.id) === null,
      unknownOrder: readOrder("alice", "missing") === null,
      empty: createOrder("alice", []) === null,
      unknownSku: createOrder("alice", [{ sku: "yellow", quantity: 1 }]) === null,
      fraction: createOrder("alice", [{ sku: "amber", quantity: 1.5 }]) === null,
      zero: createOrder("alice", [{ sku: "amber", quantity: 0 }]) === null,
      duplicates: createOrder("alice", [{ sku: "amber", quantity: 3 }, { sku: "amber", quantity: 3 }]) === null,
    };
  `,
};

export function inside(path: string, root: string): string {
  const resolved = realpathSync(path);
  const rel = relative(realpathSync(root), resolved);
  if (!rel || rel === ".." || rel.startsWith("../") || rel.startsWith("..\\") || isAbsolute(rel))
    throw new Error("Expected an artifact inside the isolated worktree");
  return resolved;
}

export function probeCommand(o: { cwd: string; scratch: string; kind: keyof typeof probes; goal?: number }) {
  const kind = sandboxKind();
  if (kind === "none") throw new Error("An OS sandbox is required to verify generated code");
  const file = inside(join(o.cwd, o.kind === "store" ? "checkout.mjs" : "game.mjs"), o.cwd);
  if (!statSync(file).isFile()) throw new Error("Expected a regular module file");
  const cwd = realpathSync(o.cwd);
  mkdirSync(o.scratch, { recursive: true });
  const js = `
    import { isDeepStrictEqual as same } from "node:util";
    const url = ${JSON.stringify(pathToFileURL(file).href)};
    const goal = ${JSON.stringify(o.goal ?? 5)};
    process.stdout.write(JSON.stringify(await (async () => { ${probes[o.kind]} })()));
  `;
  return sandboxed(
    {
      kind,
      paths: { read: [cwd], write: [], deny: [o.scratch], noWrite: [], readOnly: true, noNetwork: true },
      dataDir: o.scratch,
    },
    process.execPath,
    ["--permission", `--allow-fs-read=${cwd}`, "--input-type=module", "--eval", js],
  );
}

export const data = (e: IonEvent) => e.data as Record<string, unknown>;

export function eventCounts(events: IonEvent[]) {
  const count = (type: IonEvent["type"]) => events.filter((event) => event.type === type).length;
  const usage = events.filter((e) => e.type === EV.usageReported).map(data);
  const sum = (field: string) => {
    const reported = usage.map((e) => e[field]).filter((n): n is number => typeof n === "number");
    return reported.length ? reported.reduce((a, b) => a + b, 0) : null;
  };
  return {
    chats: events.filter((e) => e.type === EV.chatCreated && data(e).by === "ion").length,
    questions: count(EV.needRaised),
    toolCalls: count(EV.toolStarted),
    costUsd: sum("costUsd"),
    inputTokens: sum("inputTokens"),
    outputTokens: sum("outputTokens"),
    totalTokens: sum("totalTokens"),
  };
}

export const passing = (checks: unknown) =>
  typeof checks === "object" &&
  checks !== null &&
  Object.keys(checks).length > 0 &&
  Object.values(checks).every((v) => v === true);
