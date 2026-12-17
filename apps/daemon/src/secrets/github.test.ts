import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { cancelRefresh, githubAccount, githubStorage, refreshGithub, saveGithub } from "./github.js";
import { createVault } from "./vault.js";
import { KeychainDenied, memorySecrets } from "./index.js";

const response = {
  access_token: "new-access",
  token_type: "bearer",
  expires_in: 28800,
  ticket: "b".repeat(80),
  refresh_token_expires_in: 15897600,
};
const grant = JSON.stringify({
  token: "old-access",
  expires: Date.now() - 1,
  ticket: "a".repeat(80),
  until: Date.now() + 100000,
});
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "ion-refresh-"));
  const keychain = memorySecrets();
  const open = () => githubStorage(keychain, createVault({ dir, keychain }), true);
  const keys = open();
  const plugins = { githubExpiry: vi.fn() };
  const send = vi.fn(async () => ({ status: 200, header: () => null, text: JSON.stringify(response) }));
  const net = { dns: async () => [{ address: [1, 1, 1, 1].join("."), family: 4 as const }], send };
  return { dir, open, keychain, keys, plugins, net };
}

// User Dec 17: GitHub stopped at access expiry and Keychain faults broke an already unlocked session.
it("rotates once in the unlocked vault, verifies restart and keeps renewal material out of plaintext", async () => {
  const d = fixture();
  await d.keys.set(githubAccount, grant);
  const denied = vi.spyOn(d.keychain, "get").mockRejectedValue(new KeychainDenied());
  await Promise.all([refreshGithub(d), refreshGithub(d)]);
  expect(d.net.send).toHaveBeenCalledTimes(1);
  expect(denied).not.toHaveBeenCalled();
  await expect(d.open().get(githubAccount)).rejects.toThrow(KeychainDenied);
  denied.mockRestore();
  expect(JSON.parse((await d.open().get(githubAccount))!)).toMatchObject({
    token: "new-access",
    ticket: response.ticket,
  });
  for (const name of readdirSync(d.dir)) {
    const raw = readFileSync(join(d.dir, name), "utf8");
    expect(raw).not.toContain("new-access");
    expect(raw).not.toContain(response.ticket);
  }
  expect(d.keychain.all().size).toBe(1);
  await refreshGithub(d);
  expect(d.net.send).toHaveBeenCalledTimes(1);
});

it("rejects malformed or incomplete rotation, preserving old state", async () => {
  const d = fixture();
  await d.keys.set(githubAccount, grant);
  for (const expires_in of [-1, 0, "8h", Infinity]) {
    await expect(saveGithub(d, { ...response, expires_in })).rejects.toThrow();
  }
  d.net.send.mockResolvedValueOnce({ status: 503, header: () => null, text: "" });
  await expect(refreshGithub(d)).rejects.toThrow();
  expect(await d.keys.get(githubAccount)).toBe(grant);
  expect(d.plugins.githubExpiry).not.toHaveBeenCalled();
});

// QA Dec 17: a missing/corrupt vault must never select the previous Keychain user.
it("cannot fall back to a replaced legacy account if the vault disappears", async () => {
  const d = fixture();
  await d.keychain.set(githubAccount, "legacy");
  await saveGithub(d, response);
  await createVault({ dir: d.dir, keychain: d.keychain }).remove(githubAccount);
  expect(await d.open().get(githubAccount)).toBeNull();
});

// QA Dec 17: a concurrent expiry check could swallow a real 401.
it("checks a 401 arriving during setup against the rejected generation", async () => {
  const d = fixture();
  await saveGithub(d, response);
  d.net.send.mockResolvedValueOnce({
    status: 200,
    header: () => null,
    text: JSON.stringify({ ...response, access_token: "next", ticket: "c".repeat(80) }),
  });
  await Promise.all([refreshGithub(d), refreshGithub(d, "new-access"), refreshGithub(d, "new-access")]);
  expect(d.net.send).toHaveBeenCalledTimes(1);
  expect(JSON.parse((await d.keys.get(githubAccount))!)).toMatchObject({ token: "next" });
  await refreshGithub(d, "new-access");
  expect(d.net.send).toHaveBeenCalledTimes(1);
});

// QA Dec 17: a cancelled response must not re-enable a disabled app or overwrite a later login.
it.each(["cancel", "replace"])("fences an in-flight redemption on %s", async (mode) => {
  const d = fixture();
  await d.keys.set(githubAccount, grant);
  let resume!: () => void;
  const paused = new Promise<void>((r) => {
    resume = r;
  });
  d.net.send.mockImplementationOnce(async () => {
    await paused;
    return { status: 200, header: () => null, text: JSON.stringify(response) };
  });
  const pending = refreshGithub(d);
  await vi.waitFor(() => expect(d.net.send).toHaveBeenCalledOnce());
  if (mode === "cancel") cancelRefresh(d.keys);
  else await d.keys.set(githubAccount, "replacement");
  const next = refreshGithub(d);
  resume();
  await Promise.all([pending, next]);
  expect(d.net.send).toHaveBeenCalledTimes(1);
  expect(await d.keys.get(githubAccount)).toBe(mode === "cancel" ? grant : "replacement");
  expect(d.plugins.githubExpiry).not.toHaveBeenCalled();
});

// A stale first read cannot poison another retry after macOS restores access.
it("recovers on the same restarted vault without another login", async () => {
  const d = fixture();
  await d.keys.set(githubAccount, grant);
  const restarted = { ...d, keys: d.open() };
  vi.spyOn(d.keychain, "get").mockRejectedValueOnce(new KeychainDenied());
  await expect(refreshGithub(restarted)).rejects.toThrow(KeychainDenied);
  expect(d.net.send).not.toHaveBeenCalled();
  await refreshGithub(restarted);
  expect(d.net.send).toHaveBeenCalledOnce();
  expect(JSON.parse((await restarted.keys.get(githubAccount))!).token).toBe("new-access");
});

// Account switching: an unverified replacement must leave the previous vault record usable.
it("rolls back an unverified replacement and keeps profiles isolated", async () => {
  const d = fixture();
  await d.keys.set(githubAccount, grant);
  const other = githubStorage(d.keychain, createVault({ dir: join(d.dir, "other"), keychain: d.keychain }));
  await other.set(githubAccount, JSON.stringify({ token: "separate", expires: 1 }));
  const vault = createVault({ dir: d.dir, keychain: d.keychain });
  const get = vault.get.bind(vault);
  vi.spyOn(vault, "get").mockImplementationOnce(get).mockResolvedValueOnce(null);
  await expect(saveGithub({ ...d, keys: githubStorage(d.keychain, vault) }, response)).rejects.toThrow();
  expect(await d.open().get(githubAccount)).toBe(grant);
  expect(JSON.parse((await other.get(githubAccount))!).token).toBe("separate");
});

// QA: a fresh secondary profile must not inherit the machine-wide legacy credential.
it("isolates secondary profiles from the old global Keychain account", async () => {
  const d = fixture();
  await d.keychain.set(githubAccount, "legacy-account");
  const second = githubStorage(
    d.keychain,
    createVault({ dir: join(d.dir, "secondary"), keychain: d.keychain }),
    false,
  );
  expect(await second.get(githubAccount)).toBeNull();
  await second.set(githubAccount, "secondary-account");
  expect(await second.get(githubAccount)).toBe("secondary-account");
  expect(await d.keychain.get(githubAccount)).toBe("legacy-account");
  await second.remove(githubAccount);
  expect(await d.keychain.get(githubAccount)).toBe("legacy-account");
});

// QA: the visible account and active token cannot disagree after a failed shelf commit.
it("restores A if B's identity cannot be committed", async () => {
  const d = fixture();
  await d.keys.set(githubAccount, grant);
  d.plugins.githubExpiry.mockImplementationOnce(() => {
    throw Error("disk full");
  });
  await expect(saveGithub(d, response, "fixture-b")).rejects.toThrow();
  expect(await d.open().get(githubAccount)).toBe(grant);
});

// QA Dec 17: the OS delete command can report success without removing a legacy login.
it("refuses to report sign-out if a legacy login remains", async () => {
  const d = fixture();
  await d.keychain.set(githubAccount, "old");
  vi.spyOn(d.keychain, "remove").mockResolvedValue(undefined);
  await expect(d.keys.remove(githubAccount)).rejects.toThrow(/sign out/);
  expect(await d.keys.get(githubAccount)).toBe("old");
});
