import { ArrowUpRight } from "@ion/design-system";
import { openSettings } from "./goto.js";

export function AgentSetup() {
  return (
    <div className="quiet" role="status">
      No agent is ready.
      <button className="lnk" type="button" onClick={() => openSettings("agents")}>
        Set up an agent <ArrowUpRight aria-hidden="true" />
      </button>
    </div>
  );
}
