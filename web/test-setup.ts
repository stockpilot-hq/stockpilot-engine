// The as-of lines say "Fri" or "27 Nov" depending on today, so every web test runs on the same pinned day.
import { beforeEach, vi } from "vitest";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-28T10:00:00+05:30"));
});
