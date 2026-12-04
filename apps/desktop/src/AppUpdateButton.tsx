import { Download, RotateCw, Spinner } from "@ion/design-system";
import type { AppUpdate } from "./appUpdate.js";

function UpdateProgress({ percent, label }: { percent: number | null; label: string }) {
  return (
    <div
      className="rb app-update app-update-progress"
      role="progressbar"
      aria-label={label}
      aria-valuenow={percent ?? undefined}
      title={percent === null ? label : `${label}: ${percent}%`}
    >
      {percent === null ? <Spinner /> : `${percent}%`}
    </div>
  );
}

export function AppUpdateButton({ update, onUpdate }: { update: AppUpdate; onUpdate?: () => void }) {
  if (update.kind === "downloading")
    return <UpdateProgress percent={update.percent} label="Downloading ion update" />;
  if (update.kind === "installing") return <UpdateProgress percent={null} label="Installing ion update" />;
  const restart = update.kind === "ready";
  let label = "Restart ion to finish update";
  if (update.kind === "failed") label = "Update failed. Try again";
  if (update.kind === "available") label = `Update ion to ${update.version}`;
  return (
    <button className="rb app-update" type="button" aria-label={label} title={label} onClick={onUpdate}>
      {restart ? <RotateCw /> : <Download />}
    </button>
  );
}
