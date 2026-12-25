import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useLatestError } from "./useLatestError";

type Props = { a?: string; b?: string };

describe("useLatestError", () => {
  it("shows the newest failure over an older one listed first", () => {
    const { result, rerender } = renderHook(
      ({ a, b }: Props) => useLatestError(a, b),
      { initialProps: { a: "send failed" } as Props },
    );
    expect(result.current).toBe("send failed");

    rerender({ a: "send failed", b: "edit failed" });
    expect(result.current).toBe("edit failed");

    // Retried: the older failure is not news again.
    rerender({ a: "send failed" });
    expect(result.current).toBeUndefined();

    rerender({ a: "send failed again" });
    expect(result.current).toBe("send failed again");
  });
});
