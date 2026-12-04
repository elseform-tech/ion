import { Button } from "@ion/design-system";

// The packaged app starts its own service. Development builds may still start it from the CLI.
export function Down(p: { onRetry: () => void; starting?: boolean; packaged?: boolean }) {
  const { onRetry, starting = false } = p;
  if (starting)
    return (
      <div className="down">
        <h1>
          <i className="spin" /> Starting ion…
        </h1>
      </div>
    );
  return (
    <div className="down">
      <h1>{p.packaged ? "ion couldn't start" : "ion isn't running"}</h1>
      {!p.packaged && (
        <p>
          Start it with: <code>ion daemon start</code>
        </p>
      )}
      <Button onClick={onRetry}>Try again</Button>
    </div>
  );
}
