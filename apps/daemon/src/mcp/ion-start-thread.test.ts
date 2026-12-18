import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { expect, it, vi } from "vitest";
import { UserError } from "../api/errors.js";
import { handoffText } from "../ions/trace.js";
import { createGrants } from "./grants.js";
import { registerStartThread, type StartThread } from "./ion-start-thread.js";

async function workerTool(request: string, projects = ["shop", "app"]) {
  const startThread = vi.fn<StartThread>(async () => ({ chatId: "t-shop" }));
  const c = new Client({ name: "test", version: "0" });
  const server = new McpServer({ name: "ion", version: "0" });
  registerStartThread(server, {
    scope: {
      kind: "ion",
      ionId: projects.length === 1 ? projects[0]! : "chief",
      projects,
      turnId: "t",
      request,
    },
    grants: createGrants(),
    need: (projectId) => {
      if (projectId === "private") throw new UserError("Not allowed");
      return projectId === "app" ? { profile: "Guides and API reference" } : undefined;
    },
    startThread,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await c.connect(clientTransport);
  return {
    call: (args: Record<string, string | string[]>) => c.callTool({ name: "start_thread", arguments: args }),
    startThread,
    close: async () => {
      await c.close();
      await server.close();
    },
  };
}

// PR #119: the project ion read the refund code and also started an unnecessary worker for the same question.
it("keeps a direct question with the project ion unless the user asks for a worker", async () => {
  const question = "How big can a refund be before it needs a second approver?";
  const direct = await workerTool(question, ["payments-api"]);
  const chief = await workerTool(question, ["payments-api", "shop"]);
  const delegated = await workerTool(`Ask a worker to check this: ${question}`, ["payments-api"]);
  try {
    const args = { projectId: "payments-api", requestLines: "all" };
    const denied = await direct.call(args);
    expect(denied).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/answer/i) }] });
    expect(direct.startThread).not.toHaveBeenCalled();
    expect(await chief.call(args)).toMatchObject({ content: [{ text: expect.stringContaining("Started") }] });
    expect(await delegated.call(args)).toMatchObject({
      content: [{ text: expect.stringContaining("Started") }],
    });
  } finally {
    await Promise.all([direct.close(), chief.close(), delegated.close()]);
  }
});

it.each([
  ["What's the refund limit?", false],
  // PR #119: the project ion started a worker after this explicitly read-only explanation request.
  ["How do refunds work in this service? Just explain, don't change anything.", false],
  ["How do refunds work? Keep it read-only.", false],
  // PR #119 live eval: a direct page summary launched a worker instead of reading locally.
  ["Summarise the charges page.", false],
  ["Please summarize the README.", false],
  ["Summarize the Terms and Conditions page.", false],
  ["Summarize the charges page in a separate worker chat.", true],
  ["Summarize the changes and update the docs page.", true],
  ["Summarize the release by updating the docs page.", true],
  ["Could you show me the refund limit in a separate worker chat?", true],
  ["How do refunds work? Also add a regression test.", true],
])("distinguishes a direct question from one that names a worker chat (%s)", async (request, allowed) => {
  const { call, startThread, close } = await workerTool(request, ["payments-api"]);
  try {
    const result = await call({ projectId: "payments-api", requestLines: "all" });
    expect(result.isError ?? false).toBe(!allowed);
    expect(startThread).toHaveBeenCalledTimes(allowed ? 1 : 0);
  } finally {
    await close();
  }
});

// PR #119: even with a verbatim quote in the brief, the model restated the threshold incorrectly.
it("forwards only the selected words of the user's project task", async () => {
  const task = "Refunds over $1000 should need three approvers. Keep the $500 two-approver rule.";
  const twoChats = "Two separate chats please: add alt text to the listing, and add a checkout spinner.";
  const questionAndWork = "What's in the app project? Also, get shop to correct the README typo.";
  const approval = "Approved. Delegate only the shop fix we agreed on. Keep the other two steps on hold.";
  const reference = "Do item 3 from the earlier list.";
  const request = `${task}\nApp project: review the navigation separately.\n    Keep the navigation order.\n${twoChats}\n${questionAndWork}\n${approval}\n${reference}`;
  const { call, startThread, close } = await workerTool(request);
  try {
    for (const requestLines of [
      "0",
      "2-1",
      "8",
      "7",
      "6",
      "5",
      "1-5",
      "all",
      "4",
      "review the navigation briefly",
    ]) {
      expect(await call({ projectId: "shop", requestLines, brief: "Scope change" })).toMatchObject({
        isError: true,
      });
    }
    expect(await call({ projectId: "private", requestLines: "1" })).toMatchObject({
      isError: true,
      content: [{ text: "Not allowed" }],
    });
    expect(startThread).not.toHaveBeenCalled();
    // PR #119: OpenCode rewrote direct requests even in the field for copying the user's exact words.
    expect(
      await call({ projectId: "shop", requestLines: "1", brief: "Change the other rules too" }),
    ).toMatchObject({ content: [{ text: "Started t-shop" }] });
    expect(startThread).toHaveBeenCalledWith(
      "shop",
      expect.stringContaining(`${task}\n\nOnly perform the assigned task above.`),
      "t",
      { selectedTask: task },
    );
    expect(startThread.mock.calls[0]![1]).not.toContain("review the navigation");
  } finally {
    await close();
  }
});

// PR #119 live eval: a complete docs request got an unsupported webhook payload detail in the worker brief.
it("copies a complete request even when the ion tries to supply a rewritten brief", async () => {
  const request =
    "Add a page for the charge webhook events, charge.succeeded and charge.failed. Keep it short, in the style of the refunds page.";
  const { call, startThread, close } = await workerTool(request);
  try {
    expect(
      await call({
        projectId: "app",
        brief: "Add the page and describe the object delivered by the charge webhook.",
      }),
    ).toMatchObject({ content: [{ text: "Started t-shop" }] });
    expect(startThread).toHaveBeenCalledWith(
      "app",
      expect.stringContaining(`${request}\n\nFollow the user's words above.`),
      "t",
      {},
    );
    // Dec 18 live Playwright: workers treated the user's routing request as another task.
    expect(startThread.mock.calls[0]![1]).toContain("You are the requested worker");
    // 2026-12-17: a generic request to check gave workers no observable acceptance condition.
    expect(startThread.mock.calls[0]![1]).toContain("expected and observed");
  } finally {
    await close();
  }
});

// PR #119: joined actions for one project still belong in one verbatim worker request.
it.each([
  {
    projects: ["app"],
    request: "Update the API reference and add an example snippet. Keep all other files unchanged.",
  },
  {
    projects: ["shop", "app"],
    request: "In app, update the API reference and add an example snippet. Keep all other files unchanged.",
  },
  {
    projects: ["shop", "app"],
    request: "Update the API reference in app, and add an example snippet in app.",
  },
])("copies joined actions for a single project from $request", async ({ request, projects }) => {
  const { call, startThread, close } = await workerTool(request, projects);
  try {
    expect(await call({ projectId: "app", requestLines: "all" })).toMatchObject({
      content: [{ text: "Started t-shop" }],
    });
    expect(startThread).toHaveBeenCalledWith("app", expect.stringContaining(`${request}\n\n`), "t", {});
  } finally {
    await close();
  }
});

// PR #119 review: selecting one task dropped the limits that applied to both projects.
it("keeps shared limits as context when selecting one task line", async () => {
  const task = "Add partial refunds in shop.";
  const request = `${task}\nDocument the endpoint in app.\nFor both tasks, keep full refunds and generated files unchanged.`;
  const { call, startThread, close } = await workerTool(request, ["shop", "app"]);
  try {
    expect(await call({ projectId: "shop", requestLines: "1" })).toMatchObject({
      content: [{ text: "Started t-shop" }],
    });
    expect(startThread).toHaveBeenCalledWith(
      "shop",
      expect.stringMatching(/^Add partial refunds in shop\.\n\nOnly perform the assigned task above\./),
      "t",
      { selectedTask: task },
    );
    expect(startThread.mock.calls[0]![1]).toContain("keep full refunds and generated files unchanged.");
    expect(startThread.mock.calls[0]![1]).not.toContain("Document the endpoint in app.");
  } finally {
    await close();
  }
});

// Native PR #120 walkthrough: the dispatcher appended the sibling task and chief's coordination instructions.
it("gives concurrent workers only their assignment, shared constraints and selected prerequisites", async () => {
  const request = [
    "Start two separate chats now.",
    "Shared context: Keep both worktrees unchanged.",
    "- **Shop:** Read the first heading of README.md. Report SHOP-ONLY.",
    "- **App:** Read the first heading of README.md. Report APP-ONLY.",
    "Fixture B is the published reference for the App heading.",
    "For both workers, wait for me to approve a combined summary.",
  ].join("\n");
  const { call, startThread, close } = await workerTool(request);
  try {
    expect(await call({ projectId: "shop", requestLines: "3-4" })).toMatchObject({ isError: true });
    expect(await call({ projectId: "shop", requestLines: "4" })).toMatchObject({ isError: true });
    expect(
      await call({ projectId: "shop", brief: request.split("\n").slice(2, 4).join("\n") }),
    ).toMatchObject({
      isError: true,
    });
    for (const context of [
      ["invented contract"],
      ["Read the first heading of README.md. Report APP-ONLY."],
    ]) {
      expect(await call({ projectId: "shop", requestLines: "3", context })).toMatchObject({ isError: true });
    }
    expect(startThread).not.toHaveBeenCalled();
    const results = await Promise.all([
      call({ projectId: "shop", requestLines: "3" }),
      call({ projectId: "app", requestLines: "4", context: ["Fixture B is the published reference"] }),
    ]);
    expect(results.map((result) => result.isError ?? false)).toEqual([false, false]);
    const briefs = new Map(startThread.mock.calls.map(([project, brief]) => [project, brief]));
    expect(briefs.get("shop")).toContain("SHOP-ONLY");
    expect(briefs.get("shop")).toContain("Keep both worktrees unchanged.");
    expect(briefs.get("shop")).not.toMatch(/APP-ONLY|Fixture B|Start two separate chats|combined summary/);
    expect(briefs.get("app")).toContain("APP-ONLY");
    expect(briefs.get("app")).toContain("Keep both worktrees unchanged.");
    expect(briefs.get("app")).toContain("Fixture B is the published reference");
    expect(briefs.get("app")).not.toMatch(/SHOP-ONLY|Start two separate chats|combined summary/);
  } finally {
    await close();
  }
});

// PR #131 review: a Markdown continuation applied only to the audit, but blocked the other worker's edit.
it("keeps a task's indented read-only constraint with that task", async () => {
  const request = "- Shop: Fix the checkout bug.\n- App: Audit the documentation.\n  Read-only.";
  const { call, startThread, close } = await workerTool(request);
  try {
    expect((await call({ projectId: "shop", requestLines: "1" })).isError ?? false).toBe(false);
    expect((await call({ projectId: "app", requestLines: "2-3" })).isError ?? false).toBe(false);
    const briefs = new Map(startThread.mock.calls.map(([project, brief]) => [project, brief]));
    expect(briefs.get("shop")).not.toContain("Read-only.");
    expect(briefs.get("app")).toContain("Audit the documentation.\n  Read-only.");
  } finally {
    await close();
  }
});

// Preserve the model's scoped brief when the request actually needs a split or earlier details.
it.each([
  "Two separate chats please: update the changelog and fix the typo.",
  "Approved. Start just the docs change from the plan.",
  "Update the changelog as we discussed.",
  `Update the changelog with these notes: ${"Release note. ".repeat(310)}`,
])("keeps a scoped brief for work with multiple parts or earlier context (%s)", async (request) => {
  const { call, startThread, close } = await workerTool(request);
  const brief = "Add the already agreed summary to the changelog. Verify its date.";
  try {
    expect(await call({ projectId: "app", brief })).toMatchObject({
      content: [{ text: "Started t-shop" }],
    });
    expect(
      startThread.mock.calls.map(([project, task, turn, picks]) => [project, handoffText(task), turn, picks]),
    ).toEqual([["app", brief, "t", {}]]);
  } finally {
    await close();
  }
});

// The native handoff reproduced the whole chief request reaching both workers.
it("refuses a full multi-worker request in an interpreted brief", async () => {
  const request = "Start two separate chats now: fix the Shop listing and update the App docs.";
  const { call, startThread, close } = await workerTool(request);
  try {
    expect(await call({ projectId: "shop", brief: `Do only the relevant work. ${request}` })).toMatchObject({
      isError: true,
    });
    expect(startThread).not.toHaveBeenCalled();
  } finally {
    await close();
  }
});

// PR #119 live eval: a worker received only the approval sentence, with none of the agreed plan.
it.each(["Go ahead and delegate only step one of Plan 25.", "Delegate only step one of Plan 25."])(
  "requires the agreed task when the request approves an earlier step (%s)",
  async (request) => {
    const { call, startThread, close } = await workerTool(request);
    const brief =
      "Add Aurora Relay to CHANGELOG.md and run pnpm lint:links. Leave the other files unchanged.";
    try {
      expect(await call({ projectId: "app", requestLines: "all" })).toMatchObject({
        isError: true,
        content: [{ text: expect.stringContaining("earlier conversation") }],
      });
      expect(startThread).not.toHaveBeenCalled();
      expect(await call({ projectId: "app", brief })).toMatchObject({
        content: [{ text: "Started t-shop" }],
      });
      expect(startThread).toHaveBeenCalledWith("app", brief, "t", {});
    } finally {
      await close();
    }
  },
);

// PR #119 review: short conversational approvals were forwarded as the task.
it.each(["Sure.", "OK.", "Do it.", "Start it."])("keeps the approved task for %s", async (request) => {
  const { call, startThread, close } = await workerTool(request);
  const brief = "Update the agreed changelog and run pnpm lint:links.";
  try {
    expect(await call({ projectId: "app", requestLines: "all" })).toMatchObject({ isError: true });
    expect(startThread).not.toHaveBeenCalled();
    await call({ projectId: "app", brief });
    expect(startThread).toHaveBeenCalledWith("app", brief, "t", {});
  } finally {
    await close();
  }
});

// PR #119: chief sent Docs an unverified endpoint contract after the user requested two related tasks.
it("copies each joined task and gives its worker the original constraints", async () => {
  const request =
    "Add a partial-refund endpoint to the payments service, and document it in the API reference. Leave full refunds unchanged.";
  const { call, startThread, close } = await workerTool(request);
  try {
    for (const args of [
      { requestLines: "all" },
      { brief: "Invent a new endpoint contract." },
      { requestPart: "3" },
      // Dec 16: "document it" reached a worker with no subject in three live runs.
      { requestPart: "2" },
      { requestPart: "2", context: ["Leave full refunds unchanged."] },
    ]) {
      expect(await call({ projectId: "shop", ...args })).toMatchObject({ isError: true });
    }
    expect(startThread).not.toHaveBeenCalled();
    await call({ projectId: "shop", requestPart: "1", context: ["Leave full refunds unchanged."] });
    // Dec 16 live eval: both projects got the first task instead of distinct parts.
    expect(await call({ projectId: "app", requestPart: "1" })).toMatchObject({ isError: true });
    await call({
      projectId: "app",
      requestPart: "2",
      brief: "Use POST /guessed.",
      context: ["partial-refund endpoint"],
      selectedTask: "Publish the docs prematurely.",
    });
    expect(startThread).toHaveBeenCalledTimes(2);
    expect(startThread).toHaveBeenNthCalledWith(
      1,
      "shop",
      expect.stringContaining(`Add a partial-refund endpoint to the payments service\n\n`),
      "t",
      { selectedTask: "Add a partial-refund endpoint to the payments service" },
    );
    expect(startThread.mock.calls[0]![1]).toContain("Check that your assigned change works");
    expect(startThread.mock.calls[0]![1]).toContain("report the details the next worker needs");
    expect(startThread.mock.calls[0]![1]).toContain("report its verified contract");
    // Dec 16 live two-part routing: the contract must be an explicit deliverable, not an optional aside.
    expect(startThread.mock.calls[0]![1]).toContain("REQUIRED");
    expect(startThread.mock.calls[1]![1]).toContain("MUST NOT");
    const docs = startThread.mock.calls[1]![1];
    expect(docs).toMatch(/^document it in the API reference/);
    expect(startThread.mock.calls[0]![1]).toContain("Leave full refunds unchanged.");
    expect(startThread.mock.calls[0]![1]).not.toContain("document it in the API reference");
    expect(docs).toContain("partial-refund endpoint");
    // 2026-12-17 live review: "document it" left the upstream subject buried below generic instructions.
    expect(docs.indexOf("partial-refund endpoint")).toBeLessThan(docs.indexOf("REQUIRED"));
    expect(docs).toContain("another task");
    expect(docs).toContain("verify its actual output");
    expect(docs).not.toContain("Add a partial-refund endpoint");
    expect(docs).toContain("Verify any upstream result before making changes that depend on it");
    expect(docs).not.toContain("POST /guessed");
    expect(startThread.mock.calls[1]![3]?.selectedTask).toBe(
      "document it in the API reference. Leave full refunds unchanged.",
    );
  } finally {
    await close();
  }
});

it("does not carve an action out of a request that starts with a hold", async () => {
  const { call, startThread, close } = await workerTool(
    "Do not add a partial-refund endpoint before review, and document it only after approval.",
  );
  try {
    expect(await call({ projectId: "app", requestPart: "2" })).toMatchObject({ isError: true });
    expect(startThread).not.toHaveBeenCalled();
  } finally {
    await close();
  }
});

// PR #119: an oversized joined request must still be assignable from a scoped brief.
it("accepts a scoped brief when the joined context is too long to copy", async () => {
  const request = `Add a release note ${"with the expected changes ".repeat(170)}, and document it in the API reference.`;
  const { call, startThread, close } = await workerTool(request);
  try {
    expect(await call({ projectId: "app", requestPart: "2" })).toMatchObject({ isError: true });
    const brief = "Document the release note in the API reference.";
    expect(await call({ projectId: "app", brief })).toMatchObject({ content: [{ text: "Started t-shop" }] });
    expect(startThread).toHaveBeenCalledWith("app", expect.stringContaining(brief), "t", {});
  } finally {
    await close();
  }
});

// PR #119: a verb inside a command description does not authorize that action separately.
it("preserves a joined subordinate action in the full task", async () => {
  const request = "Add a command that engineers can run to check the cache and remove its stale entries.";
  const { call, startThread, close } = await workerTool(request);
  try {
    expect(await call({ projectId: "app", requestPart: "2" })).toMatchObject({ isError: true });
    expect(startThread).not.toHaveBeenCalled();
    expect(await call({ projectId: "app", requestLines: "all" })).toMatchObject({
      content: [{ text: "Started t-shop" }],
    });
    expect(startThread).toHaveBeenCalledWith("app", expect.stringContaining(`${request}\n\n`), "t", {});
  } finally {
    await close();
  }
});

// PR #119: punctuation inside literal examples is part of the task, never another action.
it.each([
  'Add a README note with the exact text "Keep backups; remove the local database."',
  "Add a README note with this exact text: Keep backups; remove the local database.",
  "Add a README note with the example `Keep backups; remove the stale database.`",
  "Add a README note (include Keep backups; remove the stale database).",
])("keeps literal punctuation in its original task: %s", async (request) => {
  const { call, startThread, close } = await workerTool(request);
  try {
    expect(await call({ projectId: "app", requestPart: "2" })).toMatchObject({ isError: true });
    expect(startThread).not.toHaveBeenCalled();
    expect(await call({ projectId: "app", requestLines: "all" })).toMatchObject({
      content: [{ text: "Started t-shop" }],
    });
  } finally {
    await close();
  }
});

// PR #119 live eval: two tool calls started identical workers for one code question.
it("starts a direct task once even when tool calls overlap", async () => {
  const request = "What order total qualifies for free shipping in the cart code?";
  const { call, startThread, close } = await workerTool(request);
  try {
    const results = await Promise.all([
      call({ projectId: "shop", requestLines: "all" }),
      call({ projectId: "shop", brief: "Find the free shipping threshold." }),
    ]);
    expect(startThread).toHaveBeenCalledOnce();
    expect(results.filter((r) => !r.isError)).toHaveLength(1);
    expect(await call({ projectId: "shop", requestLines: "1" })).toMatchObject({ isError: true });
    expect(startThread).toHaveBeenCalledOnce();
  } finally {
    await close();
  }
});

// PR #119 review: independent reviews on different agents had the same reservation key.
it.each([
  {
    choices: "one on Codex and one on Grok",
    first: { harness: "codex" },
    second: { harness: "grok-build" },
    exactLines: false,
  },
  {
    choices: "one on model A and one on model B",
    first: { harness: "codex", model: "model-a" },
    second: { harness: "codex", model: "model-b" },
    exactLines: false,
  },
  {
    choices: "one on Codex and one on Grok",
    first: { harness: "codex" },
    second: { harness: "grok-build" },
    exactLines: true,
  },
])(
  "keeps separate reviews distinct and rejects repeats: $choices (exact lines: $exactLines)",
  async ({ choices, first, second, exactLines }) => {
    const request = `Start two separate chats in app to review authentication, ${choices}.${exactLines ? "\nReview authentication." : ""}`;
    const { call, startThread, close } = await workerTool(request);
    const brief = {
      projectId: "app",
      ...(exactLines ? { requestLines: "2" } : { brief: "Review authentication." }),
    };
    try {
      const results = await Promise.all([
        call({ ...brief, ...first }),
        call({ ...brief, ...second }),
        call({ ...brief, ...first }),
      ]);
      expect(results.filter((result) => !result.isError)).toHaveLength(2);
      expect(results.filter((result) => result.isError)).toHaveLength(1);
      expect(startThread.mock.calls.map(([, , , picks]) => picks)).toEqual(
        expect.arrayContaining([expect.objectContaining(first), expect.objectContaining(second)]),
      );
      expect((await call(brief)).isError).toBe(true);
      expect((await call({ ...brief, harness: "codex", model: "unrequested-model" })).isError).toBe(true);
      expect(startThread).toHaveBeenCalledTimes(2);
    } finally {
      await close();
    }
  },
);

// PR #119 review: two explicitly requested independent reviews may use the same agent and brief.
it("reserves exactly two independent review chats without model picks", async () => {
  const request =
    "Start two separate chats in app to independently review authentication.\nUpdate the shipping README.";
  const { call, startThread, close } = await workerTool(request);
  const review = { projectId: "app", brief: "Independently review authentication." };
  try {
    expect((await call({ projectId: "app", requestLines: "2" })).isError).not.toBe(true);
    const results = await Promise.all([call(review), call(review), call(review)]);
    expect(results.filter((result) => !result.isError)).toHaveLength(2);
    expect((await call({ ...review, brief: "Review authentication independently." })).isError).toBe(true);
    expect(startThread).toHaveBeenCalledTimes(3);
  } finally {
    await close();
  }
});

it("does not start a second worker by changing the agent on one task", async () => {
  const { call, startThread, close } = await workerTool("Review authentication in app.");
  try {
    const review = { projectId: "app", requestLines: "all" };
    expect((await call({ ...review, harness: "codex" })).isError).not.toBe(true);
    expect((await call({ ...review, harness: "grok-build" })).isError).toBe(true);
    expect(startThread).toHaveBeenCalledOnce();
  } finally {
    await close();
  }
});

it("allows retry after a refused start and distinct tasks in one project", async () => {
  const { call, startThread, close } = await workerTool("Review the shipping rules.\nFix the cart comment.");
  try {
    const first = { projectId: "shop", requestLines: "1" };
    startThread.mockRejectedValueOnce(new UserError("Please try again."));
    expect(await call(first)).toMatchObject({ isError: true });
    expect(await call(first)).toMatchObject({ content: [{ text: "Started t-shop" }] });
    expect(await call({ projectId: "shop", requestLines: "2" })).toMatchObject({
      content: [{ text: "Started t-shop" }],
    });
    expect(startThread).toHaveBeenCalledTimes(3);
  } finally {
    await close();
  }
});

// PR #119: chief started an inventory worker for an overview the project profile already answered.
it.each([
  ["What's in the app project? Also, get shop to correct the README typo.", "app", true],
  ["What's in the app project? Also, get shop to correct the README typo.", "shop", false],
  ["What is in the app project?", "app", true],
  [
    "What's in the app project? Also, get shop to correct the README typo and update the overview in app.",
    "app",
    false,
  ],
  ["What files are in the app project?", "app", false],
  ["What's in the app project? Also, get app to correct the README typo.", "app", false],
  ["What's in the shop project?", "shop", false],
])("uses a saved overview when it covers the request (%s, %s)", async (request, projectId, refused) => {
  const { call, startThread, close } = await workerTool(request);
  try {
    const result = await call({ projectId, brief: "Inspect this project and report what you find." });
    expect(result.isError ?? false).toBe(refused);
    expect(startThread).toHaveBeenCalledTimes(refused ? 0 : 1);
  } finally {
    await close();
  }
});

// Live opencode, 2026-12-17: paraphrasing the same assignment started two chats after a question.
it("reserves the one delegated task after a question even across concurrent paraphrases", async () => {
  const { call, startThread, close } = await workerTool(
    "What is the release date? Ask shop to update its footer.",
  );
  try {
    const results = await Promise.all([
      call({ projectId: "shop", brief: "Update the shop footer." }),
      call({ projectId: "shop", brief: "Edit the footer in shop." }),
    ]);
    expect(startThread).toHaveBeenCalledTimes(1);
    expect(results.filter((result) => result.isError)).toHaveLength(1);
  } finally {
    await close();
  }
});

// QA and UX review 2026-12-17: preserve explicit parallel starts and do not claim a pending start is running.
it("keeps a second explicit chat before a question", async () => {
  const { call, startThread, close } = await workerTool(
    "Start two separate chats in shop. Fix its README. What is the release date? Ask shop to update its footer.",
  );
  try {
    for (const brief of ["Fix the README.", "Edit the footer."]) await call({ projectId: "shop", brief });
    expect(startThread).toHaveBeenCalledTimes(2);
  } finally {
    await close();
  }
});
it.each(["Ask shop to edit the footer.", "Please ask shop to edit the footer. Keep changes minimal."])(
  "keeps approval pending across a repeat of %s",
  async (task) => {
    const { call, startThread, close } = await workerTool("What is the release date? " + task);
    try {
      startThread.mockResolvedValueOnce({ asked: "Approve the agent?" });
      await call({ projectId: "shop", brief: "Update the footer." });
      expect(await call({ projectId: "shop", brief: "Edit the footer." })).toMatchObject({
        isError: true,
        content: [{ text: expect.stringMatching(/already requested/i) }],
      });
      expect(startThread).toHaveBeenCalledTimes(1);
    } finally {
      await close();
    }
  },
);
