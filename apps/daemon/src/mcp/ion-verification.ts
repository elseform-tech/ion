import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { UserError } from "../api/errors.js";
import { wrapData } from "../context/index.js";
import { looksLikeToken } from "../tools/shown.js";
import type { Grants, IonScope } from "./grants.js";
import { guard, ok } from "./result.js";

export type VerifyRequest = { projectId: string; upstreamId: string; question: string };
export type VerifyProject = (request: VerifyRequest, authorized: boolean) => Promise<string | null>;

const ACKNOWLEDGEMENT = /^(?:yes|sure|okay)[.!]\s+/i;
const DIRECT = /^(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:check|ask|verify with)\s+(?:with\s+)?/i;
const BEFORE_ASKING =
  /\b(?:wait|confirm|confirmation|approve|approval|permission|don['’]t|not|never|unless|if|until)\b/i;
const RESTRICTED =
  /\b(?:after|before|when|once|pending|without|locally|local|only|no|tomorrow|tonight|next|defer|delay|instead|except|but|provided|subject to|later)\b/i;

function ownQuestion(scope: IonScope, upstreamId: string): string | undefined {
  const request = scope.request?.trim();
  if (
    scope.report ||
    scope.routineProject ||
    !request ||
    BEFORE_ASKING.test(request) ||
    RESTRICTED.test(request)
  )
    return;
  const command = request.replace(ACKNOWLEDGEMENT, "");
  const directive = command.replace(DIRECT, "");
  if (directive === command || /[\r\n,;|&—]/.test(directive) || directive.split(/(?<=[.!?])\s+/).length > 1)
    return;
  const matches = (scope.verificationPeers ?? []).flatMap(({ id, name }) => {
    const question = [name, id, `project ${name}`, `project ${id}`]
      .map((alias) => questionAfter(directive, alias))
      .find(Boolean);
    return question ? [{ id, question }] : [];
  });
  return matches.length === 1 && matches[0]?.id === upstreamId ? matches[0].question : undefined;
}

function questionAfter(directive: string, alias: string): string {
  if (!directive.toLowerCase().startsWith(alias.toLowerCase())) return "";
  const rest = directive.slice(alias.length);
  if (!/^(?:\s+(?:for|about|whether|to check|to verify)\b|\s*:)/i.test(rest)) return "";
  return rest.replace(/^(?:\s+(?:for|about|to check|to verify)\b|\s*:)/i, "").trim();
}

export function registerVerification(
  server: McpServer,
  scope: IonScope,
  grants: Grants,
  verify?: VerifyProject,
): void {
  const peers = scope.verificationPeers;
  if (!peers?.length || !verify) return;
  server.registerTool(
    "verify_project",
    {
      description:
        "Ask a shared project ion to check a material dependency. Use chief for a missing decision or for shared context. Chief can ask the user if it cannot answer from shared records. You MUST NOT contact a peer unless the current user request explicitly directs that exact check. Use for the current task only, with no private data.",
      inputSchema: {
        upstreamId: z.string().describe(`Shared projects (IDs): ${JSON.stringify(peers)}`),
        question: z
          .string()
          .trim()
          .min(1)
          .max(4000)
          .describe("One read-only question asking for a specific file, check, or observed result."),
      },
    },
    guard(async ({ upstreamId, question }) => {
      if (!peers.some(({ id }) => id === upstreamId))
        throw new UserError("That project is not available for verification");
      const direct = ownQuestion(scope, upstreamId);
      if (upstreamId !== "chief" && !direct)
        throw new UserError(
          "Only a direct user request naming this project and question can authorize contact. Ask chief for shared evidence.",
        );
      const outbound = direct ?? question;
      if (outbound.length > 4000) throw new UserError("Enter a verification question up to 4,000 characters");
      if (outbound.split(/[^\w.+/=-]+/).some(looksLikeToken))
        throw new UserError("Remove credentials from the verification question");
      if (grants.noteVerification(scope.turnId) > 1)
        throw new UserError("This turn already asked for verification");
      const reply = await verify(
        { projectId: scope.ionId, upstreamId, question: outbound },
        upstreamId === "chief" || !!direct,
      );
      if (reply === null) throw new UserError("Verification unavailable.");
      return ok(wrapData(`verification from ${upstreamId}`, reply));
    }),
  );
}
