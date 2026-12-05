import { ApiCallError, type IonClient } from "@ion/client/browser";
import type { SettingsInfo } from "@ion/schema";
import { fireEvent, screen, within } from "@testing-library/react";
import { vi } from "vitest";

/** For tests: every setting, as the daemon reads them by default. */
export const settings: SettingsInfo = {
  quick: "grok-build",
  effort: null,
  judge: "",
  quickNow: "grok-build",
  judgeChecked: false,
  strongest: null,
  judges: {},
  maxRuns: "auto",
  autoRuns: 4,
  notifications: {
    briefing: { on: false, at: "08:30" },
    quiet: { on: true, from: "22:00", to: "08:00" },
    projects: { shop: "needs" },
  },
  ownTools: { "claude-code": true, "grok-build": true },
  ionTools: true,
  dream: { mode: "off", agent: null },
  memory: { on: true, projects: { shop: true } },
  agentOrder: ["opencode", "grok-build", "codex", "claude-code"],
  prefer: [],
  chats: "",
  chatsEffort: null,
  avoid: {},
  lastPick: null,
};

/** A daemon that answers Settings; `refuse`: settings.set says no with this reason. */
export function settingsClient(o: { now?: SettingsInfo; refuse?: string } = {}) {
  const call = vi.fn(async (cmd: string) => {
    if (cmd === "settings.get") return o.now ?? settings;
    if (cmd === "settings.set") {
      if (o.refuse) throw new ApiCallError("invalid", o.refuse);
      return o.now ?? settings;
    }
    if (cmd === "projects.list") return [{ id: "shop", name: "Shop", path: "/p/shop", starred: true }];
    return [];
  });
  return { call, subscribe: vi.fn(async () => () => {}) } as unknown as IonClient & { call: typeof call };
}

/** Opens a Settings page from the sidebar, through More when it's tucked there (Plan 21 Task 4). */
export async function openPage(name: string): Promise<void> {
  const nav = within(await screen.findByRole("navigation", { name: "Settings" }));
  if (!nav.queryByRole("button", { name }))
    fireEvent.click(nav.getByRole("button", { name: "More settings" }));
  fireEvent.click(nav.getByRole("button", { name }));
}
