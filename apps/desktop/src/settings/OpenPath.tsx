import type { LucideIcon } from "@ion/design-system";
import { openFile } from "../opener.js";
import { toast } from "../toast.js";

/**
 * Opens a file or folder of ion's (your mcp.json, the memory folder, a memory file) in its app; outside the app it
 * copies the path (and says so in a toast). `onFail`: whether the system wouldn't open it.
 */
export function OpenPath(p: {
  path: string;
  name: string;
  icon: LucideIcon;
  onFail: (failed: boolean) => void;
}) {
  const Icon = p.icon;
  return (
    <button
      className="ib"
      type="button"
      title={p.name}
      aria-label={p.name}
      onClick={() =>
        void openFile(p.path).then((r) => {
          p.onFail(r === "failed");
          if (r === "copied") toast("Path copied");
        })
      }
    >
      <Icon />
    </button>
  );
}
