import { formatDuration } from "../formatTime";

describe("formatDuration A6", () => {
  it("handles zero, negative, and NaN safely", () => {
    expect(formatDuration(0)).toBe("00:00");
    expect(formatDuration(-5000)).toBe("00:00");
    expect(formatDuration(Number.NaN)).toBe("00:00");
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe("00:00");
  });

  it("formats durations under 1 hour as MM:SS", () => {
    expect(formatDuration(65000)).toBe("01:05");
    expect(formatDuration(3599000)).toBe("59:59");
  });

  it("formats durations >= 1 hour as HH:MM:SS", () => {
    expect(formatDuration(3600000)).toBe("01:00:00");
    expect(formatDuration(7530000)).toBe("02:05:30");
  });
});
