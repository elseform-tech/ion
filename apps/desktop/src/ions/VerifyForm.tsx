import type { IonClient } from "@ion/client/browser";
import type { ProjectInfo } from "@ion/schema";
import { useState } from "react";

type VerifyProps = { client: IonClient; projectId: string; projects: ProjectInfo[] };

function useVerification(p: VerifyProps) {
  const [upstreamId, setUpstream] = useState("");
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const submit = async (target: ProjectInfo | undefined) => {
    if (!target || !question.trim() || pending) return;
    setError("");
    setPending(true);
    try {
      await p.client.call("ion.verify", {
        projectId: p.projectId,
        upstreamId: target.id,
        question: question.trim(),
      });
      setQuestion("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t ask for verification");
    } finally {
      setPending(false);
    }
  };
  return { upstreamId, setUpstream, question, setQuestion, pending, error, submit };
}

function upstreamOptions({ projectId, projects }: VerifyProps) {
  const shared = projects.filter((project) => project.shareWithIon !== false);
  if (!shared.some((project) => project.id === projectId)) return [];
  return shared.filter((project) => project.id !== projectId && project.id !== "default");
}

export function VerifyForm(p: VerifyProps) {
  const { upstreamId, setUpstream, question, setQuestion, pending, error, submit } = useVerification(p);
  const upstreams = upstreamOptions(p);
  if (!upstreams.length) return null;
  const target = upstreams.find((project) => project.id === upstreamId);
  return (
    <details className="verify-form">
      <summary>Verify with another project</summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit(target);
        }}
      >
        <label>
          Upstream project
          <select
            value={target?.id ?? ""}
            onChange={(event) => setUpstream(event.currentTarget.value)}
            disabled={pending}
          >
            <option value="" disabled>
              Choose a project
            </option>
            {upstreams.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name ?? project.id}
              </option>
            ))}
          </select>
        </label>
        <label>
          Question
          <textarea
            value={question}
            onChange={(event) => setQuestion(event.currentTarget.value)}
            maxLength={4000}
            rows={2}
            disabled={pending}
          />
        </label>
        <button type="submit" disabled={pending || !target || !question.trim()}>
          Ask through chief
        </button>
        {pending && <p role="status">Waiting for verification</p>}
        {error && <p role="alert">{error}</p>}
      </form>
    </details>
  );
}
