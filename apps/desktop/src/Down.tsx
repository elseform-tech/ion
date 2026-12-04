import { Avatar, Button } from "@ion/design-system";

type StartupStage = "starting" | "connecting";
const startupLabel: Record<StartupStage, string> = {
  starting: "Starting the local engine…",
  connecting: "Connecting to ion…",
};

// The packaged app starts its own service. Development builds may still start it from the CLI.
export function Down(p: { onRetry: () => void; stage?: StartupStage; packaged?: boolean }) {
  if (p.stage)
    return (
      <main className="down down--startup">
        <Avatar ion="chief" state="working" />
        <h1>Starting ion</h1>
        <p role="status">{startupLabel[p.stage]}</p>
      </main>
    );
  return (
    <main className="down">
      <h1>{p.packaged ? "ion couldn't start" : "ion isn't running"}</h1>
      {!p.packaged && (
        <p>
          Start it with: <code>ion daemon start</code>
        </p>
      )}
      <Button onClick={p.onRetry}>Try again</Button>
    </main>
  );
}
