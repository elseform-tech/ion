import { Markdown } from "../chats/Message.js";
import type { IonClient } from "@ion/client/browser";
import { useEffect, useState } from "react";

export function Instructions({
  name,
  part,
  client,
  title,
}: {
  name: string;
  part: string;
  client: IonClient;
  title: string;
}) {
  const [body, show] = useState<string>();
  const [open, toggle] = useState(false);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const missing = "Skill unavailable. Check the installed files.";
    void client.call("plugins.guide", { name }).then(
      (rows) => {
        if (live) show(rows.find((x) => x.id === part)?.body ?? missing);
      },
      () => {
        if (live) show(missing);
      },
    );
    return () => {
      live = false;
    };
  }, [name, part, client, open]);
  return (
    <div className="app-guide">
      <button
        className="app-read"
        type="button"
        aria-expanded={open}
        aria-label={"Read " + title}
        onClick={() => toggle(!open)}
      >
        {title}
      </button>
      {open && <Markdown text={body ?? "Reading…"} noImages />}
    </div>
  );
}
