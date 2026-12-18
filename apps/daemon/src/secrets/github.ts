import { keyAccount, type Secrets } from "./index.js";
import { post, type Net } from "./oauth-net.js";
import { UserError } from "../api/errors.js";

export const githubAccount = keyAccount("plugin:github:github", "GITHUB_TOKEN");
export const exchangeUrl = new URL("https://ion-github-auth.vercel.app/api/exchange");
type Storage = { keys: Secrets; plugins: { githubExpiry(n: number, login?: string): void } };
type Connection = Storage & { net: Net };
type Response = Record<string, unknown>;

// Renewable grants use the same OS-keyed, atomic vault as other OAuth providers.
// A legacy token is still readable. Never put renewal material into the CLI keychain line.
const migrated = '{"vault":true}';

async function store(keys: Secrets, vault: Secrets, value: string, legacy: boolean) {
  const prior = await vault.get(githubAccount);
  if (legacy && prior === null && !value.startsWith("{")) {
    await keys.set(githubAccount, value);
    return verify(keys, value);
  }
  const old = legacy && prior === null ? await keys.get(githubAccount) : null;
  await vault.set(githubAccount, value);
  try {
    await verify(vault, value);
    if (old && old !== migrated) {
      await keys.set(githubAccount, migrated);
      await verify(keys, migrated);
    }
  } catch (error) {
    if (prior !== null) await vault.set(githubAccount, prior);
    else await vault.remove(githubAccount);
    throw error;
  }
}
async function verify(storage: Secrets, value: string) {
  if ((await storage.get(githubAccount)) !== value)
    throw new UserError(
      "GitHub authorized Ion, but Ion couldn’t verify saved access. Check your keychain and retry.",
    );
}

export function githubStorage(keychain: Secrets, vault: Secrets, legacy = false): Secrets {
  let writing = Promise.resolve();
  function write(run: () => Promise<void>) {
    const commit = writing.then(run);
    writing = commit.catch(() => {});
    return commit;
  }
  return {
    async get(id) {
      if (id !== githubAccount) return keychain.get(id);
      await writing;
      const saved = (await vault.get(id)) ?? (legacy ? await keychain.get(id) : null);
      return saved === migrated ? null : saved;
    },
    set(id, value) {
      if (id !== githubAccount) return keychain.set(id, value);
      return write(() => store(keychain, vault, value, legacy));
    },
    async remove(id) {
      if (id !== githubAccount) return keychain.remove(id);
      cancelRefresh(this);
      await write(async () => {
        if (legacy) await removeVerified(keychain, id);
        await removeVerified(vault, id);
      });
    },
  };
}

async function removeVerified(storage: Secrets, id: string) {
  await storage.remove(id);
  if ((await storage.get(id)) !== null) throw new UserError("Couldn’t sign out of GitHub. Retry.");
}

function deadline(seconds: unknown) {
  if (typeof seconds !== "number" || !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 31536000)
    throw new UserError("Invalid GitHub expiry.");
  return Date.now() + 1000 * seconds;
}

function credentials(t: Response) {
  const token = t.access_token;
  if (typeof token !== "string" || !/^[-.\w]{1,512}$/.test(token) || t.token_type !== "bearer")
    throw new UserError("Invalid GitHub response.");
  const expires = t.expires_in === undefined ? 0 : deadline(t.expires_in);
  if (t.ticket === undefined && t.refresh_token_expires_in === undefined)
    return { value: expires ? JSON.stringify({ token, expires }) : token, until: expires };
  if (!expires || typeof t.ticket !== "string" || !/^[-\w]{40,800}$/.test(t.ticket))
    throw new UserError("Invalid GitHub renewal.");
  const until = deadline(t.refresh_token_expires_in);
  return { value: JSON.stringify({ token, expires, ticket: t.ticket, until }), until };
}

// A grant is unavailable during commit. A successful replacement also fences pending vault reads.
const versions = new WeakMap<Pick<Secrets, "get">, number | null>();
export const githubVersion = (keys: Pick<Secrets, "get">) => versions.get(keys);
export const githubSaving = (keys: Secrets) => githubVersion(keys) === null;
export async function saveGithub(d: Storage, t: Response, login?: string) {
  const before = githubVersion(d.keys);
  if (before === null) throw new UserError("GitHub account is changing. Retry.");
  versions.set(d.keys, null);
  try {
    await commitGithub(d, t, login);
    versions.set(d.keys, (before ?? 0) + 1);
  } catch (error) {
    if (before === undefined) versions.delete(d.keys);
    else versions.set(d.keys, before);
    throw error;
  }
}
async function commitGithub(d: Storage, t: Response, login?: string) {
  const { value, until } = credentials(t);
  const previous = login ? await d.keys.get(githubAccount) : null;
  await d.keys.set(githubAccount, value);
  try {
    d.plugins.githubExpiry(until, login);
  } catch (error) {
    if (login && (await d.keys.get(githubAccount)) === value) {
      if (previous === null) await d.keys.remove(githubAccount);
      else await d.keys.set(githubAccount, previous);
    }
    throw error;
  }
}

type Flight = { done: Promise<void>; rejected: string | undefined; cancelled: boolean };
const flights = new WeakMap<Secrets, Flight>();
export function cancelRefresh(keys: Secrets) {
  const flight = flights.get(keys);
  if (flight) flight.cancelled = true;
}

// Do not retry an uncertain redemption. Only a distinct rejection queues a fresh read.
export function refreshGithub(d: Connection, rejected?: string): Promise<void> {
  const pending = flights.get(d.keys);
  if (pending) {
    if (!rejected || rejected === pending.rejected) return pending.done;
    return pending.done.then(() => (pending.cancelled ? undefined : refreshGithub(d, rejected)));
  }
  const flight: Flight = { rejected, cancelled: false, done: Promise.resolve() };
  flights.set(d.keys, flight);
  flight.done = rotate(d, () => !flight.cancelled, rejected).finally(() => flights.delete(d.keys));
  return flight.done;
}

function renewable(g: { ticket?: unknown; until?: unknown }) {
  return (
    typeof g.ticket === "string" &&
    /^[-\w]{40,800}$/.test(g.ticket) &&
    typeof g.until === "number" &&
    g.until > Date.now()
  );
}

function due(g: { token: string; expires?: number }, rejected?: string) {
  return rejected ? rejected === g.token : !!g.expires && Date.now() >= g.expires;
}

async function rotate(d: Connection, current: () => boolean, rejected?: string) {
  const saved = await d.keys.get(githubAccount);
  if (!saved || !current()) return;
  const g = saved.startsWith("{") ? JSON.parse(saved) : { token: saved };
  if (!due(g, rejected)) return;
  if (!renewable(g)) return d.plugins.githubExpiry(-1);
  const r = await post(d.net, exchangeUrl, {
    reach: { local: false },
    type: "application/json",
    body: JSON.stringify({ ticket: g.ticket }),
  });
  if ((await d.keys.get(githubAccount)) !== saved || !current()) return;
  if (r.status === 400) return d.plugins.githubExpiry(-1);
  if (r.status !== 200 || !r.json?.ticket || r.json.ticket === g.ticket)
    throw new UserError("Couldn’t renew GitHub access. Retry.");
  await saveGithub(d, r.json);
}
