// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useAppUpdate } from "./appUpdate.js";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

// The user, 2026-12-05: show the rail indicator only while the update feed offers a newer version.
it("hides the offer if the next check cannot confirm an update", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  const check = vi.mocked(invoke);
  check.mockResolvedValueOnce(null).mockResolvedValueOnce("1.2.3").mockRejectedValueOnce("Feed unavailable");
  const { result } = renderHook(useAppUpdate);
  expect(result.current.update).toBeUndefined();
  await act(async () => {});
  expect(result.current.update).toBeUndefined();
  const interval = 30 * 60 * 1000;
  await act(() => vi.advanceTimersByTimeAsync(interval).then(() => {}));
  expect(result.current.update).toEqual({ kind: "available", version: "1.2.3" });
  await act(() => vi.advanceTimersByTimeAsync(interval).then(() => {}));
  expect(result.current.update).toBeUndefined();
});

it("removes the retry indicator when the attempted version is no longer offered", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  const check = vi.mocked(invoke);
  check
    .mockResolvedValueOnce("1.2.3")
    .mockRejectedValueOnce("That ion update is no longer available")
    .mockResolvedValueOnce(null);
  const { result } = renderHook(useAppUpdate);
  await act(async () => {});
  expect(result.current.update).toEqual({ kind: "available", version: "1.2.3" });
  await act(async () => result.current.onUpdate());
  expect(result.current.update).toBeUndefined();
});
