import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { useChatChannel, useChatDraft } from "./useChatDraft";

afterEach(() => window.sessionStorage.clear());

describe("useChatDraft", () => {
  it("survives the composer unmounting and mounting again", () => {
    const first = renderHook(() => useChatDraft("camp-1", "u1"));
    act(() => first.result.current[1]("half-typed"));
    first.unmount();

    const second = renderHook(() => useChatDraft("camp-1", "u1"));

    expect(second.result.current[0]).toBe("half-typed");
  });

  it("keeps campaigns apart", () => {
    const one = renderHook(() => useChatDraft("camp-1", "u1"));
    act(() => one.result.current[1]("for camp 1"));

    const two = renderHook(() => useChatDraft("camp-2", "u1"));

    expect(two.result.current[0]).toBe("");
  });

  it("forgets the draft once cleared (sent)", () => {
    const { result, unmount } = renderHook(() => useChatDraft("camp-1", "u1"));
    act(() => result.current[1]("hello"));
    act(() => result.current[1](""));
    unmount();

    expect(
      renderHook(() => useChatDraft("camp-1", "u1")).result.current[0],
    ).toBe("");
  });

  // A shared table laptop changes hands in one tab: the next person must not
  // find the last one's unsent line.
  it("keeps users apart in the same campaign", () => {
    const st = renderHook(() => useChatDraft("camp-1", "storyteller"));
    act(() => st.result.current[1]("the cult is in the cellar"));

    const player = renderHook(() => useChatDraft("camp-1", "player"));

    expect(player.result.current[0]).toBe("");
  });

  it("neither reads nor writes before the viewer is known", () => {
    window.sessionStorage.setItem("campaignos:chat-draft:camp-1", "legacy");
    const { result, rerender } = renderHook(
      ({ userId }: { userId: string | null }) => useChatDraft("camp-1", userId),
      { initialProps: { userId: null as string | null } },
    );
    expect(result.current[0]).toBe("");

    window.sessionStorage.setItem("campaignos:chat-draft:camp-1:u1", "mine");
    rerender({ userId: "u1" });
    expect(result.current[0]).toBe("mine");
  });

  it("supports functional updates", () => {
    const { result } = renderHook(() => useChatDraft("camp-1", "u1"));
    act(() => result.current[1]("b"));
    act(() => result.current[1]((current) => `a\n${current}`));

    expect(result.current[0]).toBe("a\nb");
  });
});

describe("useChatChannel", () => {
  const PARTY = { visibility: "PARTY" as const, recipientUserIds: [] };

  it("restores the chosen channel after an unmount, per campaign", () => {
    const first = renderHook(() => useChatChannel("camp-1", "u1", PARTY));
    act(() =>
      first.result.current[1]({
        visibility: "WHISPER",
        recipientUserIds: ["u2"],
      }),
    );
    first.unmount();

    expect(
      renderHook(() => useChatChannel("camp-1", "u1", PARTY)).result.current[0],
    ).toEqual({ visibility: "WHISPER", recipientUserIds: ["u2"] });
    expect(
      renderHook(() => useChatChannel("camp-2", "u1", PARTY)).result.current[0],
    ).toEqual(PARTY);
  });

  it("falls back on a stored value it cannot read", () => {
    window.sessionStorage.setItem(
      "campaignos:chat-channel:camp-1",
      JSON.stringify({ visibility: "EVERYONE", recipientUserIds: "u2" }),
    );
    expect(
      renderHook(() => useChatChannel("camp-1", "u1", PARTY)).result.current[0],
    ).toEqual(PARTY);
  });
});
