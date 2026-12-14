import type { IonClient } from "@ion/client/browser";
import { useState } from "react";

export function ClarificationAnswer({ client, id }: { client: IonClient; id: string }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const answer = async () => {
    setSending(true);
    setError("");
    try {
      await client.call("ion.message", { ionId: "chief", text: text.trim(), clarificationId: id });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t send your answer");
      setSending(false);
    }
  };
  return (
    <form
      className="clarification-answer"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim() && !sending) void answer();
      }}
    >
      <textarea
        aria-label="Your answer"
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
        rows={2}
        maxLength={4000}
        disabled={sending}
      />
      <button className="btn pri" type="submit" disabled={!text.trim() || sending}>
        Send answer
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
