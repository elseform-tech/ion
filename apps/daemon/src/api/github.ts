import { CallbackPort } from "../secrets/oauth-callback.js";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { GITHUB_MCP, type Commands } from "@ion/schema";
import { InitializeResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { answerOf } from "../gateway/client.js";
import { githubCredential } from "../tools/plugin-servers.js";
import { send, post } from "../secrets/oauth-net.js";
import { KeychainDenied, keyAccount, type Secrets } from "../secrets/index.js";
import { UserError } from "./errors.js";
import type { Ctx } from "./commands.js";
import { connectionOf } from "./tools-oauth.js";

class RejectedLogin extends UserError {}
export async function checkGithub(net: Ctx["net"], key: string) {
  const response = await send(
    net,
    new URL(GITHUB_MCP),
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "X-MCP-Readonly": "true",
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "ion", version: "1" },
        },
      }),
    },
    { local: false },
  ).catch(() => null);
  if (response?.status === 403)
    throw new UserError("Check that the GitHub App is installed for the repository and has read access.");
  if (response?.status === 401)
    throw new RejectedLogin("GitHub refused access. Check your permissions and sign in again.");
  const answer =
    response &&
    answerOf(response.text, !!response.header("content-type")?.startsWith("text/event-stream"), 1);
  if (response?.status !== 200 || answer?.error || !InitializeResultSchema.safeParse(answer?.result).success)
    throw new UserError("Could not verify GitHub access. Retry.");
}

const account = "plugin:github:github";
// Public GitHub App identifier of github.com/apps/ion-by-elseform. Each user signs in separately.
export const githubClient = () => "Iv23lihl5eDqvIPur13F";
export async function githubReady(ctx: Ctx) {
  const saved = githubCredential(
    await ctx.tools.secrets.get(keyAccount(account, "GITHUB_TOKEN")).catch((error) => {
      if (error instanceof KeychainDenied) throw error;
      throw new UserError("Can’t read saved GitHub access. Check your keychain and retry.");
    }),
  );
  if (!saved) return false;
  try {
    await checkGithub(ctx.net, saved.token);
  } catch (error) {
    if (error instanceof RejectedLogin) return false;
    throw error;
  }
  ctx.plugins.githubExpiry(saved.expires);
  return true;
}
async function checkStorage(keys: Secrets) {
  const account = "probe:" + randomUUID();
  const marker = randomUUID();
  try {
    await keys.set(account, marker);
    if ((await keys.get(account)) !== marker) throw new Error();
  } catch (error) {
    if (error instanceof KeychainDenied) throw error;
    if (process.platform === "darwin")
      throw new UserError(
        "Can’t save access to Keychain. If you logged back in to macOS, finish active chats, quit Ion, run ion daemon stop for this same profile and reopen Ion.",
      );
    throw new UserError("Can’t save access. Check the keychain Ion uses and retry.");
  } finally {
    await keys.remove(account);
  }
}
type Flow = {
  id: string;
  state: string;
  verifier: string;
  expires: number;
  port: CallbackPort;
  timer: NodeJS.Timeout;
  done?: true;
  error?: UserError;
  used: boolean;
  saving?: boolean;
  closed?: boolean;
};
const flows = new WeakMap<Secrets, Flow>();
export function cancelGithub(keys: Secrets) {
  const f = flows.get(keys);
  if (!f) return;
  if (f.saving) {
    f.closed = true;
    return;
  }
  flows.delete(keys);
  clearTimeout(f.timer);
  void f.port.close().catch(() => {});
}
const redirect = "http://127.0.0.1:49173/oauth/callback";
const exchangeUrl = new URL("https://ion-github-auth.vercel.app/api/exchange");
const random = () => randomBytes(32).toString("base64url");
async function exchange(ctx: Ctx, f: Flow, code: string) {
  for (let i = 0; i < 3; i++) {
    valid(ctx.tools.secrets, f);
    const r = await post(ctx.net, exchangeUrl, {
      reach: { local: false },
      type: "application/json",
      body: JSON.stringify({ code, verifier: f.verifier }),
    }).catch(() => null);
    valid(ctx.tools.secrets, f);
    if (r?.status === 429 && i < 2) {
      const wait = Math.max(2 ** i, Number(r.header("retry-after")) || 1);
      if (wait > 30 || Date.now() + wait * 1000 >= f.expires) break;
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      continue;
    }
    const t = r?.json;
    if (
      r?.status !== 200 ||
      typeof t?.access_token !== "string" ||
      !/^[-\w.]+$/.test(t.access_token) ||
      t.token_type !== "bearer"
    )
      break;
    await finish(ctx, f, t.access_token, t.expires_in);
    return;
  }
  throw new UserError("Couldn’t complete GitHub sign-in. Retry sign-in.");
}
async function callback(ctx: Ctx, f: Flow, q: URLSearchParams) {
  const failure = { ok: false, page: "Sign-in incomplete. Return to Ion." };
  if (f.used || q.getAll("state").length !== 1 || q.get("state") !== f.state) return failure;
  f.used = true;
  try {
    valid(ctx.tools.secrets, f);
    const code = q.get("code");
    if (q.has("error") || !code || q.getAll("code").length !== 1)
      throw new UserError("GitHub sign-in declined.");
    await exchange(ctx, f, code);
    f.done = true;
    return { ok: true, page: "GitHub connected. Return to Ion." };
  } catch (e) {
    f.error = e instanceof UserError ? e : new UserError("Couldn’t sign in. Retry.");
    return failure;
  } finally {
    f.saving = false;
    if (f.closed || Date.now() >= f.expires) {
      clearTimeout(f.timer);
      if (flows.get(ctx.tools.secrets) === f) flows.delete(ctx.tools.secrets);
    }
  }
}
async function begin(ctx: Ctx, client: string) {
  const keys = ctx.tools.secrets;
  if (flows.has(keys)) throw new UserError("GitHub sign-in already open.");
  if (await githubReady(ctx)) return { state: "connected" as const };
  await checkStorage(keys);
  const id = randomUUID(),
    state = random(),
    verifier = random();
  const port: CallbackPort = new CallbackPort(
    (q) => callback(ctx, f, q),
    () => !!(f.done || f.error),
    [49173],
  );
  if (!(await port.open()))
    throw new UserError("GitHub sign-in port is busy. Close the other sign-in and retry.");
  const timer = setTimeout(() => {
    if (flows.get(keys)?.id === id) cancelGithub(keys);
  }, 300000);
  timer.unref();
  const f: Flow = { id, state, verifier, port, timer, used: false, expires: Date.now() + 300000 };
  flows.set(keys, f);
  const params = new URLSearchParams({
    client_id: client,
    redirect_uri: redirect,
    state,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  return {
    state: "pending" as const,
    id,
    url: "https://github.com/login/oauth/authorize?" + params,
    wait: 1,
  };
}
function valid(keys: Secrets, f: Flow) {
  if (flows.get(keys) !== f || Date.now() >= f.expires)
    throw new UserError("GitHub sign-in expired. Try again.");
}
async function finish(ctx: Ctx, f: Flow, token: string, ttl: unknown) {
  await checkGithub(ctx.net, token);
  const s = await connectionOf(ctx, account);
  valid(ctx.tools.secrets, f);
  if (s?.transport !== "http" || s.url !== GITHUB_MCP || s.headers.Authorization !== "Bearer ${GITHUB_TOKEN}")
    throw new UserError("Review GitHub setup.");

  // The provider grant is verified. From here the Keychain write and readback are one commit.
  f.saving = true;
  const expires = typeof ttl === "number" ? Date.now() + 1000 * ttl : 0;
  const stored = expires ? JSON.stringify({ token, expires }) : token;
  const key = keyAccount(account, "GITHUB_TOKEN");
  try {
    await ctx.tools.secrets.set(key, stored);
    if ((await ctx.tools.secrets.get(key)) !== stored) throw new Error();
  } catch (error) {
    if (error instanceof KeychainDenied) throw new UserError("GitHub authorized Ion. " + error.message);
    throw new UserError(
      "GitHub authorized Ion, but Ion couldn’t verify saved access. Check your keychain and retry.",
    );
  }
  ctx.plugins.githubExpiry(expires);
}
type Login = Commands["plugins.github"];
export async function githubSignIn(ctx: Ctx, a: Login["args"]): Promise<Login["result"]> {
  const keys = ctx.tools.secrets;
  const f = flows.get(keys);
  if (a.action === "cancel") {
    if (f?.id === a.id) cancelGithub(keys);
    return { state: "cancelled" };
  }
  const client = githubClient();
  if (!ctx.plugins.preview().some((p) => p.name === "github" && p.source === "builtin:github" && !p.disabled))
    throw new UserError("Install and enable GitHub first.");
  if (a.action === "begin") return begin(ctx, client);
  if (!f || f.id !== a.id || a.action !== "poll") throw new UserError("GitHub sign-in expired. Try again.");
  if (Date.now() >= f.expires) cancelGithub(keys);
  valid(keys, f);
  if (!f.done && !f.error) return { state: "pending", wait: 1 };
  cancelGithub(keys);
  if (f.error) throw f.error;
  return { state: "connected" };
}
