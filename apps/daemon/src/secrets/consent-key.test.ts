import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createPlugins } from "../tools/plugins/index.js";
import { createSigner } from "./consent-key.js";
import { memorySecrets } from "./index.js";
import { createVault } from "./vault.js";
import { githubAccount, githubStorage, saveGithub } from "./github.js";

// Dec 17, user: OAuth completion verified an installed part and replaced the consent key before saving GitHub.
async function install() {
  const home = mkdtempSync(join(tmpdir(), "ion-consent-"));
  const dir = join(home, "vault");
  const keychain = memorySecrets();
  const open = () => createVault({ dir, keychain });
  const apps = () => createPlugins({ dir: join(home, "plugins"), sign: createSigner(open()) });
  const plugins = apps();
  await plugins.add("builtin:github");
  await plugins.setPart("github", "mcp:github", true);
  const file = join(dir, readdirSync(dir)[0]!);
  const enabled = async (p = apps()) => (await p.servers())[0]!.on;
  return { keychain, file, apps, enabled, open };
}

it.each(["missing", "wrong", "denied"])(
  "preserves consent when the Keychain answer is %s and recovers without approval",
  async (failure) => {
    const d = await install();
    const bytes = readFileSync(d.file);
    const set = vi.spyOn(d.keychain, "set");
    const read = vi.spyOn(d.keychain, "get");
    if (failure === "denied") read.mockRejectedValueOnce(Error("locked"));
    else read.mockResolvedValueOnce(failure === "wrong" ? "ff".repeat(32) : null);
    const restarted = d.apps();
    expect(await d.enabled(restarted)).toBe(false);
    expect(set).not.toHaveBeenCalled();
    expect(readFileSync(d.file)).toEqual(bytes);
    expect(await d.enabled(restarted)).toBe(true);
    const keys = githubStorage(d.keychain, d.open());
    await saveGithub(
      { keys, plugins: restarted },
      { access_token: "fixture", token_type: "bearer", expires_in: 3600 },
      "demo",
    );
    expect(await d.open().get(githubAccount)).toContain("fixture");
    expect(await d.enabled()).toBe(true);
    expect(readFileSync(d.file)).toEqual(bytes);
  },
);

it("verification cannot recreate a missing key or overwrite unreadable ciphertext", async () => {
  const d = await install();
  const other = d.file + ".held";
  renameSync(d.file, other);
  const p = d.apps();
  expect(await d.enabled(p)).toBe(false);
  expect(() => readFileSync(d.file)).toThrow();
  writeFileSync(d.file, "damaged");
  expect(await d.enabled(p)).toBe(false);
  expect(readFileSync(d.file, "utf8")).toBe("damaged");
  renameSync(other, d.file);
  expect(await d.enabled(p)).toBe(true);
});

it("only absence is reported as an empty vault entry", async () => {
  const d = await install();
  renameSync(d.file, d.file + ".held");
  mkdirSync(d.file);
  await expect(d.open().get("consent-key")).rejects.toThrow();
});

it("refuses a malformed signing key without replacing it", async () => {
  const keys = memorySecrets();
  await keys.set("consent-key", "bad");
  await expect(createSigner(keys)("plugin")).rejects.toThrow();
  expect(await keys.get("consent-key")).toBe("bad");
});

// Dec 17, QA: concurrent startup must never replace a key another signer just saved.
it("allows only one first writer of the approval key", async () => {
  const d = await install();
  const bytes = readFileSync(d.file);
  await expect(d.open().set("consent-key", "00".repeat(32))).rejects.toThrow();
  expect(readFileSync(d.file)).toEqual(bytes);
  expect(await d.enabled()).toBe(true);
});

it("cannot initialize a missing master key when saving tokens in an existing vault", async () => {
  const d = await install();
  const set = vi.spyOn(d.keychain, "set");
  vi.spyOn(d.keychain, "get").mockResolvedValueOnce(null);
  await expect(d.open().set("token", "fixture")).rejects.toThrow();
  expect(set).not.toHaveBeenCalled();
  expect(await d.enabled()).toBe(true);
});
