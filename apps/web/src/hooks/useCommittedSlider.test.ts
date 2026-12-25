import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useCommittedSlider } from "./useCommittedSlider";

function change(value: number) {
  return { target: { value: String(value) } };
}

describe("useCommittedSlider", () => {
  it("reports the server's value when nothing is being dragged", () => {
    const { result } = renderHook(() => useCommittedSlider(0.8, vi.fn()));

    expect(result.current.value).toBe(0.8);
  });

  it("follows the finger without committing", () => {
    const commit = vi.fn();
    const { result } = renderHook(() => useCommittedSlider(0.8, commit));

    act(() => result.current.onChange(change(0.5)));
    act(() => result.current.onChange(change(0.2)));

    expect(result.current.value).toBe(0.2);
    expect(commit).not.toHaveBeenCalled();
  });

  // The first commit's answer used to clear whatever was pending, so a second
  // drag begun while it was in flight snapped back under the pointer.
  it("keeps a newer drag when an earlier commit lands", async () => {
    let land: () => void = () => {};
    const commit = vi.fn(
      () => new Promise<void>((resolve) => (land = resolve)),
    );
    const { result } = renderHook(() => useCommittedSlider(0.8, commit));

    act(() => result.current.onChange(change(0.5)));
    act(() => result.current.onPointerUp());
    act(() => result.current.onChange(change(0.2)));
    await act(async () => land());

    expect(result.current.value).toBe(0.2);
  });

  it("commits once, with where it was let go", () => {
    const commit = vi.fn();
    const { result } = renderHook(() => useCommittedSlider(0.8, commit));

    act(() => result.current.onChange(change(0.5)));
    act(() => result.current.onChange(change(0.2)));
    act(() => result.current.onPointerUp());

    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith(0.2);
  });

  // Three ways a gesture can end, and a value dropped on any of them is a
  // control that silently ignored the user.
  it.each([
    ["a pointer release", (props: { onPointerUp: () => void }) => props],
    [
      "a key release",
      (props: { onKeyUp: () => void }) => ({
        onPointerUp: props.onKeyUp,
      }),
    ],
    [
      "losing focus",
      (props: { onBlur: () => void }) => ({
        onPointerUp: props.onBlur,
      }),
    ],
  ])("commits on %s", (_name, endWith) => {
    const commit = vi.fn();
    const { result } = renderHook(() => useCommittedSlider(0.8, commit));

    act(() => result.current.onChange(change(0.3)));
    act(() => endWith(result.current).onPointerUp());

    expect(commit).toHaveBeenCalledWith(0.3);
  });

  it("does nothing when released without a drag", () => {
    const commit = vi.fn();
    const { result } = renderHook(() => useCommittedSlider(0.8, commit));

    act(() => result.current.onPointerUp());

    expect(commit).not.toHaveBeenCalled();
  });

  // Clearing the pending value at commit time rather than at resolution would
  // snap the thumb back to the server's old value for the length of the round
  // trip, which reads as the control fighting the hand that moved it.
  it("holds the dragged value until the server has it", async () => {
    let settle = () => {};
    const commit = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          settle = resolve;
        }),
    );
    const { result } = renderHook(() => useCommittedSlider(0.8, commit));

    act(() => result.current.onChange(change(0.2)));
    act(() => result.current.onPointerUp());

    expect(result.current.value).toBe(0.2);

    await act(async () => {
      settle();
    });

    expect(result.current.value).toBe(0.8);
  });

  // A refused mutation still hands control back, rather than stranding the
  // slider on a position the server never accepted.
  it("hands control back when the commit rejects", async () => {
    const commit = vi.fn(() => Promise.reject(new Error("nope")));
    const { result } = renderHook(() => useCommittedSlider(0.8, commit));

    act(() => result.current.onChange(change(0.2)));
    await act(async () => {
      result.current.onPointerUp();
    });

    expect(result.current.value).toBe(0.8);
  });
});
