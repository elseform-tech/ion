import { ionToolsOn, loadUserConfig } from "@ion/config";
import {
  githubAccount,
  githubSaving,
  exchangeUrl,
  refreshGithub,
  cancelRefresh,
  saveGithub,
} from "../secrets/github.js";
import { CallbackPort } from "../secrets/oauth-callback.js";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { EV, GITHUB_MCP, type Commands } from "@ion/schema";
import { InitializeResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { answerOf } from "../gateway/client.js";
import { githubCredential } from "../tools/plugin-servers.js";
import { send, post } from "../secrets/oauth-net.js";
import {
  KeychainError,
  KEYCHAIN_LOCKED,
  KeychainDenied,
  keyAccount,
  type Secrets,
} from "../secrets/index.js";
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
export async function githubReady(ctx: Ctx, rejected?: string): Promise<boolean> {
  await refreshGithub({ keys: ctx.tools.secrets, plugins: ctx.plugins, net: ctx.net }, rejected).catch(
    (e) => {
      storageError(e);
      throw new UserError("Couldn’t read or renew saved GitHub access. Retry.");
    },
  );
  const saved = githubCredential(
    await ctx.tools.secrets.get(keyAccount(account, "GITHUB_TOKEN")).catch((error) => {
      storageError(error);
      throw new UserError("Can’t read saved GitHub access. Check your keychain and retry.");
    }),
  );
  if (!saved || saved.token === rejected) return false;
  try {
    await checkGithub(ctx.net, saved.token);
  } catch (error) {
    if (error instanceof RejectedLogin) return rejected ? false : githubReady(ctx, saved.token);
    throw error;
  }
  const login = saved.expires ? await identity(ctx.net, saved.token).catch(() => undefined) : undefined;
  const current = await ctx.tools.secrets.get(keyAccount(account, "GITHUB_TOKEN"));
  if (githubCredential(current)?.token !== saved.token) throw new UserError("GitHub account changed. Retry.");
  ctx.plugins.githubExpiry(saved.expires, login);
  return true;
}
function storageError(error: unknown) {
  if (error instanceof KeychainDenied || error instanceof UserError) throw error;
  if (error instanceof KeychainError && error.message === KEYCHAIN_LOCKED)
    throw new UserError("Unlock your keychain, then retry.");
}
async function checkStorage(keys: Secrets) {
  const account = "probe:" + randomUUID();
  const marker = randomUUID();
  try {
    await keys.set(account, marker);
    if ((await keys.get(account)) !== marker) throw new Error();
  } catch (error) {
    storageError(error);
    if (process.platform === "darwin")
      throw new UserError(
        "Ion can’t save GitHub access. Check your login keychain in Keychain Access, then retry.",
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
  cancelRefresh(keys);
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
    await finish(ctx, f, t.access_token, t);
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
      void f.port.close().catch(() => {});
      if (flows.get(ctx.tools.secrets) === f) flows.delete(ctx.tools.secrets);
    }
  }
}
async function begin(ctx: Ctx, client: string, switching = false) {
  const keys = ctx.tools.secrets;
  if (flows.has(keys)) throw new UserError("GitHub sign-in already open.");
  if (!switching && (await githubReady(ctx))) return { state: "connected" as const };
  await checkStorage(ctx.tools.tokens);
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
    ...(switching ? { prompt: "select_account" } : {}),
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
async function identity(net: Ctx["net"], token: string) {
  const res = await send(
    net,
    new URL("https://api.github.com/user"),
    {
      method: "GET",
      headers: {
        Authorization: "Bearer " + token,
        accept: "application/vnd.github+json",
        "User-Agent": "Ion",
      },
      maxBytes: 65536,
    },
    { local: false },
  );
  if (res.status === 200) {
    const { login, id } = JSON.parse(res.text);
    if (
      Number.isSafeInteger(id) &&
      id > 0 &&
      typeof login === "string" &&
      /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(login)
    )
      return login;
  }
  throw new UserError("Couldn’t verify GitHub identity. Retry.");
}

async function finish(ctx: Ctx, f: Flow, token: string, t: Record<string, unknown>) {
  await checkGithub(ctx.net, token);
  const login = await identity(ctx.net, token);
  const s = await connectionOf(ctx, account);
  valid(ctx.tools.secrets, f);
  if (s?.transport !== "http" || s.url !== GITHUB_MCP || s.headers.Authorization !== "Bearer ${GITHUB_TOKEN}")
    throw new UserError("Review GitHub setup.");

  // The provider grant is verified. From here the Keychain write and readback are one commit.
  f.saving = true;
  cancelRefresh(ctx.tools.secrets);
  try {
    await saveGithub({ keys: ctx.tools.secrets, plugins: ctx.plugins }, t, login);
    ctx.store.append({
      chatId: null,
      runId: null,
      origin: "daemon",
      type: EV.toolSignedIn,
      data: { id: account },
    });
  } catch (error) {
    if (error instanceof KeychainDenied) throw new UserError("GitHub authorized Ion. " + error.message);
    storageError(error);
    throw new UserError(
      "GitHub authorized Ion, but Ion couldn’t verify saved access. Check your keychain and retry.",
    );
  }
}
type Login = Commands["plugins.github"];
export async function githubSignIn(ctx: Ctx, a: Login["args"]): Promise<Login["result"]> {
  if (a.action === "identity") return { state: (await existingLogin(ctx)) ? "connected" : "unavailable" };
  return signIn(ctx, a);
}
async function signIn(ctx: Ctx, a: Login["args"]): Promise<Login["result"]> {
  const keys = ctx.tools.secrets;
  const f = flows.get(keys);
  if (a.action === "cancel") {
    if (f?.id === a.id) cancelGithub(keys);
    return { state: "cancelled" };
  }
  const client = githubClient();
  if (!ctx.plugins.preview().some((p) => p.name === "github" && p.source === "builtin:github" && !p.disabled))
    throw new UserError("Install and enable GitHub first.");
  if (a.action === "begin" || a.action === "switch") return begin(ctx, client, a.action === "switch");
  if (!f || f.id !== a.id || a.action !== "poll") throw new UserError("GitHub sign-in expired. Try again.");
  if (Date.now() >= f.expires) cancelGithub(keys);
  valid(keys, f);
  if (!f.done && !f.error) return { state: "pending", wait: 1 };
  cancelGithub(keys);
  if (f.error) throw f.error;
  return { state: "connected" };
}

// Installed renders the shelf first. A name lookup must never begin OAuth or rotate a grant.
const identities = new WeakMap<Secrets, { pending: Promise<boolean>; retry: number }>();
function installedGithub(ctx: Ctx) {
  if (!ionToolsOn(loadUserConfig(ctx.configFile).config)) return undefined;
  return ctx.plugins
    .preview()
    .find(
      (p) =>
        p.source === "builtin:github" &&
        !p.disabled &&
        !p.setup &&
        p.parts?.some((part) => part.id === "mcp:github" && part.on),
    );
}
async function resolveLogin(ctx: Ctx) {
  const keys = ctx.tools.secrets;
  const saved = await keys.get(githubAccount);
  const grant = githubCredential(saved);
  if (!grant || githubSaving(keys) || !installedGithub(ctx)) return false;
  const login = await identity(ctx.net, grant.token);
  if ((await keys.get(githubAccount)) !== saved || githubSaving(keys) || !githubCredential(saved))
    return false;
  const app = installedGithub(ctx);
  if (!app || app.githubLogin) return false;
  ctx.plugins.githubExpiry(undefined, login);
  return true;
}
function existingLogin(ctx: Ctx) {
  const keys = ctx.tools.secrets;
  const app = installedGithub(ctx);
  if (!app || githubSaving(keys)) return false;
  if (app.githubLogin) return true;
  const previous = identities.get(keys);
  if (previous && previous.retry > Date.now()) return previous.pending;
  const entry = { pending: resolveLogin(ctx).catch(() => false), retry: Infinity };
  identities.set(keys, entry);
  void entry.pending.then((ok) => {
    if (ok) identities.delete(keys);
    else entry.retry = Date.now() + 30000;
  });
  return entry.pending;
}
