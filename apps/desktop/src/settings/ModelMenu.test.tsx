// @vitest-environment jsdom
import { Zap } from "@ion/design-system";
import type { HarnessInfo } from "@ion/schema";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ModelRow } from "./ModelMenu.js";

afterEach(cleanup);

// The user, 2026-11-29: a model Settings names that the agent no longer lists is said plainly, and its default shows.
const claude: HarnessInfo = {
  id: "claude-code",
  label: "Claude Code",
  installed: true,
  signedIn: true,
  models: [
    { id: "opus", label: "Opus" },
    { id: "claude-fable-5[1m]", label: "Fable" },
  ],
  defaultModel: null,
  modelsLive: true,
};
const data = (h: HarnessInfo) => ({
  harnesses: [h],
  settings: null,
  ions: [],
  projects: [],
  reload: () => {},
});
const row = (h: HarnessInfo, spec: string) =>
  render(
    <ModelRow data={data(h)} icon={Zap} label="Ions think with" spec={spec} now={null} onPick={() => {}} />,
  );

it("says a model its agent no longer offers, and shows its default", () => {
  row(claude, "claude-code:claude-fable-4");
  // Quiet settings (the user, 2026-11-29): a mark by its name, its words on hover.
  expect(
    screen.getByRole("img", { name: "claude-fable-4 isn't offered by Claude Code any more" }),
  ).toBeTruthy();
  expect((screen.getByLabelText("Ions think with model") as HTMLSelectElement).value).toBe("");
});

it("names the live models (Fable) and says nothing of one still offered, or of a built-in list", () => {
  row(claude, "claude-code:claude-fable-5[1m]");
  expect(screen.queryByText(/any more/)).toBeNull();
  expect(screen.getByRole("option", { name: "Fable" })).toBeTruthy();
  cleanup();
  row({ ...claude, modelsLive: false }, "claude-code:claude-fable-4");
  expect(screen.queryByText(/any more/)).toBeNull();
});
