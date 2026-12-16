import { randomUUID } from "node:crypto";
import { GITHUB_MCP, type Commands } from "@ion/schema";
import { InitializeResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { answerOf } from "../gateway/client.js";
import { githubCredential } from "../tools/plugin-servers.js";
import { send, post, type Net } from "../secrets/oauth-net.js";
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
// Public Device Flow identifier of github.com/apps/ion-by-elseform. Each user signs in separately.
export const githubClient = () => (process.env.ION_GITHUB_CLIENT_ID ?? "Iv23lihl5eDqvIPur13F").trim();
type Flow = { id: string; client: string; device: string; next: number; expires: number; wait: number };
const flows = new WeakMap<Secrets, Flow>();
export const cancelGithub = (secrets: Secrets) => flows.delete(secrets);
async function request(net: Net, path: string, data: Record<string, string>) {
  const r = await post(net, new URL("https://github.com/login/" + path), {
    reach: { local: false },
    type: "application/x-www-form-urlencoded",
    headers: { accept: "application/json" },
    body: new URLSearchParams(data).toString(),
  }).catch(() => null);
  if (r?.status !== 200 || !r.json) throw new UserError("Could not reach GitHub. Retry sign-in.");
  return r.json;
}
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
    throw new UserError("Can’t save access. Check the keychain Ion uses and retry.");
  } finally {
    await keys.remove(account);
  }
}
async function begin(ctx: Ctx, client: string) {
  cancelGithub(ctx.tools.secrets);
  if (await githubReady(ctx)) return { state: "connected" as const };
  await checkStorage(ctx.tools.secrets);
  const r = await request(ctx.net, "device/code", { client_id: client });
  if (
    typeof r.device_code !== "string" ||
    !r.device_code ||
    typeof r.user_code !== "string" ||
    !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(r.user_code) ||
    r.verification_uri !== "https://github.com/login/device"
  )
    throw new UserError("Check Ion’s GitHub registration and enable device flow.");
  const wait = Math.max(5, Number(r.interval) || 5);
  const expires = Date.now() + 1000 * Math.min(900, Number(r.expires_in) || 900);
  const id = randomUUID();
  flows.set(ctx.tools.secrets, {
    id,
    client,
    device: r.device_code,
    wait,
    next: Date.now() + wait * 1000,
    expires,
  });
  return { state: "pending" as const, id, code: r.user_code, wait };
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
  cancelGithub(ctx.tools.secrets);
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
type Device = Commands["plugins.github"];
async function poll(ctx: Ctx, f: Flow): Promise<Device["result"]> {
  const keys = ctx.tools.secrets;
  valid(keys, f);
  if (Date.now() < f.next) return { state: "pending", wait: f.wait };
  f.next = Infinity;
  const r = await request(ctx.net, "oauth/access_token", {
    client_id: f.client,
    device_code: f.device,
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
  });
  valid(keys, f);
  if (r.error === "slow_down") f.wait += 5;
  if (r.error === "authorization_pending" || r.error === "slow_down") {
    f.next = Date.now() + f.wait * 1000;
    return { state: "pending", wait: f.wait };
  }
  if (
    typeof r.access_token !== "string" ||
    !/^[\w.-]+$/.test(r.access_token) ||
    String(r.token_type).toLowerCase() !== "bearer"
  ) {
    cancelGithub(keys);
    throw new UserError(
      r.error === "access_denied" ? "GitHub sign-in declined." : "GitHub sign-in expired. Try again.",
    );
  }
  await finish(ctx, f, r.access_token, r.expires_in);
  return { state: "connected" };
}
export async function githubSignIn(ctx: Ctx, a: Device["args"]): Promise<Device["result"]> {
  const keys = ctx.tools.secrets;
  const f = flows.get(keys);
  if (a.action === "cancel") {
    if (f && f.id === a.id) cancelGithub(keys);
    return { state: "cancelled" };
  }
  const client = githubClient();
  if (!client) return { state: "unavailable" };
  if (!ctx.plugins.preview().some((p) => p.name === "github" && p.source === "builtin:github" && !p.disabled))
    throw new UserError("Install and enable GitHub first.");
  if (a.action === "begin") return begin(ctx, client);
  if (!f || f.id !== a.id || a.action !== "poll" || f.client !== client)
    throw new UserError("GitHub sign-in expired. Try again.");
  return poll(ctx, f);
}
