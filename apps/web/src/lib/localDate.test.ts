import { describe, expect, it } from "vitest";

import { endOfLocalDay, todayLocalDate } from "./localDate";

describe("endOfLocalDay", () => {
  it("is the last millisecond of that day in the reader's own timezone", () => {
    const end = new Date(endOfLocalDay("2026-03-14"));

    expect(end.getFullYear()).toBe(2026);
    expect(end.getMonth()).toBe(2);
    expect(end.getDate()).toBe(14);
    expect(end.getHours()).toBe(23);
    expect(end.getMinutes()).toBe(59);
    expect(end.getSeconds()).toBe(59);
  });
});

describe("todayLocalDate", () => {
  it("formats the local calendar date with padding", () => {
    expect(todayLocalDate(new Date(2026, 0, 5, 23, 30))).toBe("2026-01-05");
  });
});
