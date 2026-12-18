import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
import { createGrants, type IonScope } from "./grants.js";
import { registerVerification } from "./ion-verification.js";

async function setup(scope: IonScope) {
  const grants = createGrants();
  const verify = vi.fn(async () => "The fixture records one checkout.");
  const server = new McpServer({ name: "ion", version: "0" });
  registerVerification(server, scope, grants, verify);
  const c = new Client({ name: "test", version: "0" });
  const [send, receive] = InMemoryTransport.createLinkedPair();
  await Promise.all([c.connect(send), server.connect(receive)]);
  return { c, verify };
}

const report = { kind: "ion", ionId: "shop", projects: ["shop"], turnId: "review", report: true } as const;

describe("project verification tool", () => {
  const peers = [
    { id: "app", name: "Mobile App" },
    { id: "docs", name: "Docs" },
  ];

  // Dec 16: a model-selected destination is prohibited even if the agent tries to send.
  it("blocks a model-selected project during a report", async () => {
    const { c, verify } = await setup({ ...report, projects: ["shop"], verificationPeers: peers });
    try {
      const call = (upstreamId: string, question = "Which fixture records the checkout count?") =>
        c.callTool({ name: "verify_project", arguments: { upstreamId, question } });
      expect((await call("private")).isError).toBe(true);
      expect((await call("app", "Check key ghp_1234567890FakeAbcDef01234")).isError).toBe(true);
      expect(verify).not.toHaveBeenCalled();
      expect((await call("app")).isError).toBe(true);
      expect(verify).not.toHaveBeenCalled();
    } finally {
      await c.close();
    }
  });

  // Dec 14: authorization comes from the user's own directive, not the agent's question or a project mention.
  it.each([
    // QA Dec 16: conditions and local-only instructions must not grant peer contact.
    ["Ask Docs about the release only after I approve", "docs", "", false],
    ["Ask Docs about the release only if tests fail", "docs", "", false],
    ["Check Docs for the release locally without contacting the Docs ion", "docs", "", false],
    ["Ask Docs about the release but never send this request", "docs", "", false],
    ["Check Docs for the release using local files only", "docs", "", false],
    ["Check Docs for the release, no contact with the team", "docs", "", false],
    ["Ask Docs about the release tomorrow", "docs", "", false],
    ["Ask Docs about the release only on my instruction", "docs", "", false],
    ["Ask Docs about the release", "docs", "the release", true],
    ["Can you check Mobile App for the actual checkout count?", "app", "the actual checkout count?", true],
    [
      "Yes. Can you check project Mobile App for this information Shop needs: does replay preserve event_id?",
      "app",
      "this information Shop needs: does replay preserve event_id?",
      true,
    ],
    ["Can you check Mobile App for the actual checkout count?", "docs", "What did the agent pick?", false],
    ["Would Mobile App be a good project to check?", "app", "What did the agent pick?", false],
    [
      "Can you check Mobile App for the checkout count? Wait for my confirmation.",
      "app",
      "What did the agent pick?",
      false,
    ],
    [
      "Can you check Mobile App about whether we should contact Docs?",
      "docs",
      "What did the agent pick?",
      false,
    ],
    ["Don't ask Mobile App for the total.", "app", "What did the agent pick?", false],
  ])("authorizes only the named, actionable request %s", async (request, upstreamId, question, approved) => {
    const { c, verify } = await setup({
      ...report,
      report: undefined,
      projects: ["shop"],
      turnId: "direct",
      request,
      verificationPeers: peers,
    });
    try {
      await c.callTool({
        name: "verify_project",
        arguments: { upstreamId, question: "What did the agent pick?" },
      });
      if (!approved) expect(verify).not.toHaveBeenCalled();
      else
        expect(verify).toHaveBeenCalledExactlyOnceWith({ projectId: "shop", upstreamId, question }, approved);
    } finally {
      await c.close();
    }
  });

  it("omits the tool when a turn has no authorized peers", async () => {
    const { c } = await setup({ ...report, projects: ["shop"] });
    try {
      expect(c.getServerCapabilities()?.tools).toBeUndefined();
    } finally {
      await c.close();
    }
  });
});
