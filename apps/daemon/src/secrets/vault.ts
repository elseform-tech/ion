import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import {
  chmodSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { KeychainError, type Secrets, VAULT_KEY } from "./index.js";

import { CONSENT_ACCOUNT } from "./consent-key.js";

const IV = 12;
const TAG = 16;

/**
 * Values too big for the keychain (OAuth tokens), kept in ion's data folder instead: one file per account,
 * AES-256-GCM with the account as additional data, under a key that lives only in the keychain. Files are 0600 in a
 * 0700 folder and written whole (a temp file, then renamed), so a failed write leaves the last good one.
 */
export function createVault(o: { dir: string; keychain: Secrets }): Secrets {
  let key: Promise<Buffer> | null = null;
  const fileOf = (account: string) =>
    join(o.dir, `${createHash("sha256").update(account).digest("hex").slice(0, 32)}.vault`);

  /** The vault's key, made once and kept in the keychain. */
  const keyOf = (create: boolean): Promise<Buffer> => {
    key ??= (async () => {
      const kept = await o.keychain.get(VAULT_KEY);
      if (kept && /^[0-9a-f]{64}$/.test(kept)) return Buffer.from(kept, "hex");
      if (kept !== null) throw new KeychainError("Invalid vault key in the keychain");
      if (!create || readdirSync(o.dir).some((name) => name.endsWith(".vault")))
        throw new KeychainError("Missing vault key in the keychain");
      const made = randomBytes(32);
      await o.keychain.set(VAULT_KEY, made.toString("hex"));
      if ((await o.keychain.get(VAULT_KEY)) !== made.toString("hex"))
        throw new KeychainError("The keychain did not keep the vault key");
      return made;
    })();
    // A keychain that couldn't answer is asked again next time.
    key.catch(() => (key = null));
    return key;
  };

  return {
    async get(account) {
      let raw: Buffer;
      try {
        raw = readFileSync(fileOf(account));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw new KeychainError("Cannot read the vault file");
      }
      const current = keyOf(false);
      const value = open(await current, account, raw);
      if (value !== null) return value;
      // A stale Keychain answer must not poison later reads or look like a new install.
      if (key === current) key = null;
      throw new KeychainError("Cannot unlock the vault file");
    },
    async set(account, value) {
      mkdirSync(o.dir, { recursive: true, mode: 0o700 });
      const sealed = seal(await keyOf(true), account, value);
      chmodSync(o.dir, 0o700);
      const file = fileOf(account);
      if (account === CONSENT_ACCOUNT) return publishOnce(file, sealed);
      writeFileSync(`${file}.tmp`, sealed, { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    },
    async remove(account) {
      rmSync(fileOf(account), { force: true });
    },
  };
}

function seal(key: Buffer, account: string, value: string): Buffer {
  const iv = randomBytes(IV);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(account, "utf8"));
  const body = Buffer.concat([c.update(value, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}

/** The value, or null when it was sealed for another account or under another key, or was changed. */
function open(key: Buffer, account: string, raw: Buffer): string | null {
  if (raw.length < IV + TAG) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, IV));
    d.setAAD(Buffer.from(account, "utf8"));
    d.setAuthTag(raw.subarray(IV, IV + TAG));
    return Buffer.concat([d.update(raw.subarray(IV + TAG)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

function publishOnce(file: string, sealed: Buffer): void {
  // Publish the complete file only if no other process has already created it.
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, sealed, { mode: 0o600, flag: "wx" });
    linkSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}
