import { Markdown } from "../chats/Message.js";
import type { IonClient } from "@ion/client/browser";
import { X } from "@ion/design-system";
import { useEffect, useId, useRef, useState } from "react";

type Props = { name: string; part: string; client: IonClient; label: string };
function SkillBody({ client, name, part }: Props) {
  const [guide, show] = useState<{ body: string; description?: string }>();

  useEffect(() => {
    let live = true;
    const missing = { body: "Skill unavailable. Check the installed files." };
    void client.call("plugins.guide", { name }).then(
      (rows) => {
        if (live) show(rows.find((x) => x.id === part) ?? missing);
      },
      () => {
        if (live) show(missing);
      },
    );
    return () => {
      live = false;
    };
  }, [name, part, client]);
  return (
    <article tabIndex={0} aria-label="Skill instructions">
      {guide?.description && <p>{guide.description}</p>}
      <Markdown text={guide?.body ?? "Reading…"} noImages />
    </article>
  );
}
export function Instructions(props: Props) {
  const { label } = props;
  const [open, toggle] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useId();
  return (
    <>
      <button
        ref={trigger}
        className="app-read"
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={"Read Skill · " + label}
        onClick={() => {
          toggle(true);
          dialog.current?.showModal();
        }}
      >
        {label}
      </button>
      <dialog
        className="skill-guide"
        ref={dialog}
        aria-labelledby={heading}
        onClose={() => {
          toggle(false);
          trigger.current?.focus({ preventScroll: true });
        }}
      >
        <header>
          <h3 id={heading}>{label}</h3>
          <button
            type="button"
            className="ib"
            title="Close skill"
            aria-label="Close skill"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </header>
        {open && <SkillBody {...props} />}
      </dialog>
    </>
  );
}
