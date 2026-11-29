import { ApiCallError, type IonClient } from "@ion/client/browser";
import { Copy } from "@ion/design-system";
import { useState } from "react";
import { useCallError } from "../callError.js";
import { CANT_OPEN, openLink } from "../opener.js";
import { Mark } from "./marks.js";
import { copy, toast } from "../toast.js";

/**
 * What a connection needs before a chat can use it, and giving it: its keys (saved to the keychain) and its sign-in.
 * Your own connections and a plugin's servers (Plan 24 Task 6) share these, each by its connection id.
 */

/** A daemon refusal that means the server can't register ion: it needs a client ID from you. */
const NEEDS_CLIENT = /needs a client ID/;

/**
 * Boxes saved together on Enter, masked where they hold a secret. What you typed stays until it's saved (then it's
 * gone from here for good: the daemon keeps it in the keychain); `onSave` says whether it was.
 */
function Fields(p: {
  names: { name: string; masked: boolean }[];
  onSave: (v: Record<string, string>) => Promise<boolean>;
}) {
  const [v, setV] = useState<Record<string, string>>({});
  return (
    <div className="srow">
      {p.names.map(({ name, masked }) => (
        <input
          key={name}
          className="fin mono"
          type={masked ? "password" : "text"}
          autoComplete="off"
          spellCheck={false}
          aria-label={name}
          placeholder={name}
          value={v[name] ?? ""}
          onChange={(e) => setV({ ...v, [name]: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            void p.onSave(v).then((saved) => saved && setV({}));
          }}
        />
      ))}
    </div>
  );
}

export type Given = { clientId: string; clientSecret?: string };

/** A server that can't register ion: your client ID for it (and its secret, if it has one, masked). */
function ClientFields({ onSave }: { onSave: (g: Given) => Promise<boolean> }) {
  const names = [
    { name: "Client ID", masked: false },
    { name: "Client secret", masked: true },
  ];
  return (
    <Fields
      names={names}
      onSave={async (v) => {
        const clientId = v["Client ID"]?.trim();
        if (!clientId) return false;
        return onSave({ clientId, ...(v["Client secret"] ? { clientSecret: v["Client secret"] } : {}) });
      }}
    />
  );
}

/** A sign-in page on this computer (plain http): never opened by the app; its address, to copy into your browser. */
function LocalPage({ url }: { url: string }) {
  return (
    <div className="srow">
      <code className="g">{url}</code>
      <button
        className="ib"
        type="button"
        title="Copy"
        aria-label="Copy"
        onClick={() => copy(url)}
      >
        <Copy />
      </button>
    </div>
  );
}

/** Sign in, Sign in again, or Add key: what a server needs before it can be used. */
export function Needs(p: { needs: string | undefined; onSignIn: () => void; onKey: () => void }) {
  const { needs } = p;
  if (needs === "sign in" || needs === "sign in again")
    return (
      <button className="btn" type="button" onClick={p.onSignIn}>
        {needs === "sign in" ? "Sign in" : "Sign in again"}
      </button>
    );
  if (needs === "key")
    return (
      <button className="btn" type="button" onClick={p.onKey}>
        Add key
      </button>
    );
  return null;
}

/** What a connection needs, as its mark: the keys it's missing, or a sign-in (with Add key or Sign in beside it). */
export function NeedMark({ needs, missing }: { needs: string | undefined; missing?: string[] | undefined }) {
  if (needs === "key") return <Mark kind="key" text={missing?.length ? `Needs a key: ${missing.join(", ")}` : "Needs a key"} />;
  if (needs === "sign in" || needs === "sign in again") return <Mark kind="signIn" text="Needs sign-in" />;
  return null;
}

export type Open = null | "key" | "client" | { local: string };

/**
 * Signing in and keys for one connection (by its id): what's open under its row, why the last try failed, and the
 * calls. `saved`: the daemon's answer once a key is kept.
 */
export function useAccess<T>(client: IonClient, id: string, saved: (t: T) => void) {
  const [error, run, clear] = useCallError();
  const [open, setOpen] = useState<Open>(null);
  const failed = (message: string) => run(Promise.reject(new ApiCallError("invalid", message)));
  const signIn = (given?: Given): Promise<boolean> =>
    client.call("tools.signIn", { id, ...given }).then(
      ({ url }) => {
        clear();
        if (url.startsWith("https://")) {
          setOpen(null);
          openLink(url).catch(() => failed(CANT_OPEN));
        } else setOpen({ local: url });
        return true;
      },
      (e: unknown) => {
        run(Promise.reject(e));
        if (e instanceof Error && NEEDS_CLIENT.test(e.message)) setOpen("client");
        return false;
      },
    );
  const saveKeys = async (v: Record<string, string>): Promise<boolean> => {
    const given = Object.entries(v).filter(([, key]) => key);
    try {
      for (const [name, key] of given) saved((await client.call("tools.setKey", { id, name, key })) as T);
      clear();
      if (given.length) toast(given.length === 1 ? "Key saved" : "Keys saved");
      return given.length > 0;
    } catch (e) {
      run(Promise.reject(e));
      return false;
    }
  };
  return { error, clear, run, open, setOpen, signIn, saveKeys };
}

/** What opens under a connection's row: its key boxes, its client ID boxes, or a local sign-in page's address. */
export function AccessFields(p: {
  open: Open;
  missing: string[];
  saveKeys: (v: Record<string, string>) => Promise<boolean>;
  signIn: (given?: Given) => Promise<boolean>;
}) {
  return (
    <>
      {p.open === "key" && p.missing.length > 0 && (
        <Fields names={p.missing.map((name) => ({ name, masked: true }))} onSave={p.saveKeys} />
      )}
      {p.open === "client" && <ClientFields onSave={p.signIn} />}
      {typeof p.open === "object" && p.open && <LocalPage url={p.open.local} />}
    </>
  );
}
