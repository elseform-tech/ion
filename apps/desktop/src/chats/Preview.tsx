import type { IonClient } from "@ion/client/browser";
import type { FilePreview } from "@ion/schema";
import { useEffect, useState } from "react";
import { why } from "../callError.js";

export { Tasks } from "./Tasks.js";

type PreviewProps = {
  client: IonClient;
  chatId: string;
  path: string | null;
  /** The chat's changes moved: the file is read again. */
  version?: number;
  /** The chat deleted it: nothing to read. */
  deleted?: boolean;
};

/** The file as it is now: read when picked, and again each time the chat's changes move. */
function useFile({ client, chatId, path, version, deleted }: PreviewProps) {
  const [file, setFile] = useState<FilePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setFile(null);
    setError(null);
  }, [chatId, path]);
  useEffect(() => {
    if (!path || deleted) return;
    let live = true;
    void client.call("chat.file", { chatId, path }).then(
      (f) => {
        if (!live) return;
        setFile(f);
        setError(null);
      },
      (e: unknown) => live && setError(why(e)),
    );
    return () => {
      live = false;
    };
  }, [client, chatId, path, deleted, version]);
  return { file, error };
}

/** A file of the chat's worktree as it is: code and text, HTML rendered in a locked frame, an image. */
export function Preview(p: PreviewProps) {
  const { file, error } = useFile(p);
  const { path } = p;
  if (!path) return <div className="changes-empty">No files yet</div>;
  if (p.deleted) return <div className="changes-empty">Deleted</div>;
  if (error) return <div className="changes-empty">{error}</div>;
  if (!file) return null;
  return (
    <div className="preview">
      <div className="lh2">{file.path}</div>
      {file.kind === "text" && <pre className="code">{file.text}</pre>}
      {/* No scripts, forms or navigation: an agent's page is shown, never run. */}
      {file.kind === "html" && <iframe title={file.path} sandbox="" srcDoc={file.text} />}
      {file.kind === "image" && <img src={file.dataUrl} alt={file.path} />}
      {file.kind === "binary" && <div className="changes-empty">Can't preview this file</div>}
    </div>
  );
}
