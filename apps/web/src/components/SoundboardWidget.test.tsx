import { createRef } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery, useSubscription } from "urql";

import { SoundboardWidget } from "./SoundboardWidget";
import type { SoundboardWidgetHandle } from "./SoundboardWidget";
import {
  CampaignSoundscapeDocument,
  OnSoundscapeChangedDocument,
  PauseSoundscapeChannelDocument,
  PlaySoundscapeChannelDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return {
    ...actual,
    useQuery: vi.fn(),
    useSubscription: vi.fn(),
    useMutation: vi.fn(),
  };
});

// The widget renders a YT container and calls into the player; the iframe API
// is not something jsdom can load, and none of these tests are about it.
const youtube = {
  loadVideo: vi.fn(),
  play: vi.fn(),
  pause: vi.fn(),
  seekTo: vi.fn(),
  getCurrentTime: vi.fn(() => 0),
  getPlayerState: vi.fn(() => -1),
  setVolume: vi.fn(),
};
// The options are half the contract now: `enabled` is what keeps the player
// from being constructed — and youtube.com from being contacted at all —
// before the listener joins, and `onBlocked` is how a refused autoplay reaches
// the prompt. Captured so tests can assert the first and fire the second.
let youtubeOptions: { enabled?: boolean; onBlocked?: () => void } = {};
vi.mock("../lib/youtubePlayer", () => ({
  useYouTubePlayer: (
    _ref: unknown,
    options: { enabled?: boolean; onBlocked?: () => void } = {},
  ) => {
    youtubeOptions = options;
    return youtube;
  },
}));

const NOW = Date.parse("2026-06-01T12:00:00.000Z");

function channel(overrides: Record<string, unknown> = {}) {
  return {
    id: "channel-1",
    source: "UPLOAD",
    trackId: "track-1",
    videoId: null,
    label: "Rain",
    trackUrl: "/uploads/camp-1/abc.mp3",
    mixVolume: 1,
    loop: true,
    state: "PLAYING",
    offsetSeconds: 0,
    startedAt: new Date(NOW - 30_000).toISOString(),
    durationSeconds: 600,
    ...overrides,
  };
}

const play = vi.fn().mockResolvedValue({ data: {} });
const pause = vi.fn().mockResolvedValue({ data: {} });

function setupMocks(channels: ReturnType<typeof channel>[]) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === CampaignSoundscapeDocument) {
      return [
        {
          data: {
            campaignSoundscape: {
              campaignId: "camp-1",
              serverNow: new Date(NOW).toISOString(),
              maxChannels: 8,
              channels,
            },
          },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useSubscription).mockImplementation(((args: { query: unknown }) => {
    if (args.query === OnSoundscapeChangedDocument) {
      return [{ data: undefined, fetching: false, stale: false }, vi.fn()];
    }
    throw new Error("Unexpected subscription in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === PlaySoundscapeChannelDocument) {
      return [{ fetching: false, stale: false }, play];
    }
    if (document === PauseSoundscapeChannelDocument) {
      return [{ fetching: false, stale: false }, pause];
    }
    throw new Error("Unexpected mutation in test");
  }) as never);
}

/**
 * The widget renders collapsed, and the tray button that expands it belongs
 * to Taskbar — so tests open it the same way CampaignDesktopPage does, through
 * the imperative handle.
 */
function renderExpanded(role: "PLAYER" | "STORYTELLER") {
  const ref = createRef<SoundboardWidgetHandle>();

  render(<SoundboardWidget ref={ref} campaignId="camp-1" role={role} />);
  act(() => ref.current?.expand());

  return ref;
}

/**
 * Expands the panel and opts in, which is what every test about audio
 * *sounding* needs: the mix starts silent on purpose, so a widget that has
 * merely rendered is supposed to be doing nothing at all.
 */
async function renderJoined(role: "PLAYER" | "STORYTELLER") {
  const ref = renderExpanded(role);

  await userEvent.click(screen.getByRole("button", { name: /Join the mix/ }));

  return ref;
}

beforeEach(() => {
  vi.clearAllMocks();
  youtubeOptions = {};
  window.localStorage.clear();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("SoundboardWidget", () => {
  it("lists the mix with each channel's derived playhead", async () => {
    setupMocks([channel()]);

    renderExpanded("PLAYER");

    expect(screen.getByText("Rain")).toBeInTheDocument();
    // Started 30s before serverNow, so the position is derived, not stored.
    expect(screen.getByText("0:30")).toBeInTheDocument();
  });

  it("says so when nothing is playing", async () => {
    setupMocks([]);

    renderExpanded("STORYTELLER");

    expect(screen.getByText("Nothing playing.")).toBeInTheDocument();
  });

  describe("tray visibility", () => {
    // A writer needs a way in before anything is playing, so they can open
    // the board at all.
    it("reports visible to a writer with an empty mix", () => {
      setupMocks([]);
      const onTrayVisibleChange = vi.fn();

      render(
        <SoundboardWidget
          campaignId="camp-1"
          role="STORYTELLER"
          onTrayVisibleChange={onTrayVisibleChange}
        />,
      );

      expect(onTrayVisibleChange).toHaveBeenLastCalledWith(true);
    });

    it("reports hidden to a player with an empty mix", () => {
      setupMocks([]);
      const onTrayVisibleChange = vi.fn();

      render(
        <SoundboardWidget
          campaignId="camp-1"
          role="PLAYER"
          onTrayVisibleChange={onTrayVisibleChange}
        />,
      );

      expect(onTrayVisibleChange).toHaveBeenLastCalledWith(false);
    });

    it("reports visible to a player once something is in the mix", () => {
      setupMocks([channel()]);
      const onTrayVisibleChange = vi.fn();

      render(
        <SoundboardWidget
          campaignId="camp-1"
          role="PLAYER"
          onTrayVisibleChange={onTrayVisibleChange}
        />,
      );

      expect(onTrayVisibleChange).toHaveBeenLastCalledWith(true);
    });
  });

  describe("controls", () => {
    it("gives a writer play/pause for each channel", async () => {
      setupMocks([channel({ state: "PAUSED", startedAt: null })]);

      renderExpanded("STORYTELLER");
      await userEvent.click(screen.getByLabelText("Play Rain"));

      expect(play).toHaveBeenCalledWith({ id: "channel-1" });
    });

    it("pauses a playing channel", async () => {
      setupMocks([channel()]);

      renderExpanded("STORYTELLER");
      await userEvent.click(screen.getByLabelText("Pause Rain"));

      expect(pause).toHaveBeenCalledWith({ id: "channel-1" });
    });

    // A player hears the mix but does not drive it; the server refuses them
    // anyway, and showing a button that always fails is worse than none.
    it("gives a player no transport controls", async () => {
      setupMocks([channel()]);

      renderExpanded("PLAYER");

      expect(screen.queryByLabelText("Pause Rain")).not.toBeInTheDocument();
    });

    // But they always get their own levels — that is the point of the split
    // between the DM's mix volume and each listener's trim.
    it("gives a player their own master and per-channel volume", async () => {
      setupMocks([channel()]);

      renderExpanded("PLAYER");

      expect(screen.getByLabelText("Master volume")).toBeInTheDocument();
      expect(screen.getByLabelText("Rain volume for me")).toBeInTheDocument();
    });

    it("mutes and unmutes locally without touching the server", async () => {
      setupMocks([channel()]);

      renderExpanded("PLAYER");
      await userEvent.click(screen.getByLabelText("Mute"));

      expect(screen.getByLabelText("Unmute")).toBeInTheDocument();
      expect(play).not.toHaveBeenCalled();
      expect(pause).not.toHaveBeenCalled();
    });
  });

  describe("YouTube channel", () => {
    function youtubeChannel(overrides: Record<string, unknown> = {}) {
      return channel({
        source: "YOUTUBE",
        trackId: null,
        trackUrl: null,
        videoId: "dQw4w9WgXcQ",
        durationSeconds: null,
        ...overrides,
      });
    }

    // The gate, and the whole point of this block. A YouTube channel used to
    // be driven off the channel's state alone, so a listener who had not
    // opted in heard the table's video while the panel was still offering
    // them "Join the mix" — and, when the browser refused it instead, had no
    // way to clear the refusal because nothing reported it.
    describe("before the listener joins", () => {
      it("does not build a player at all", () => {
        setupMocks([youtubeChannel()]);

        renderExpanded("PLAYER");

        // `enabled: false` is what keeps useYouTubePlayer from loading the
        // IFrame API script, so a listener who never joins never contacts
        // youtube.com.
        expect(youtubeOptions.enabled).toBe(false);
      });

      it("neither loads nor plays the video", () => {
        setupMocks([youtubeChannel()]);

        renderExpanded("PLAYER");

        expect(youtube.loadVideo).not.toHaveBeenCalled();
        expect(youtube.play).not.toHaveBeenCalled();
      });

      it("offers the mix rather than starting it", () => {
        setupMocks([youtubeChannel()]);

        renderExpanded("PLAYER");

        expect(
          screen.getByRole("button", { name: /Join the mix/ }),
        ).toBeInTheDocument();
      });
    });

    // The fixture channel started 30s before the server's `serverNow`, so the
    // video belongs 30s in — NOT at `offsetSeconds`, which is only what was
    // banked before this run and reads 0 for a channel that has never been
    // paused. Loading at the banked offset restarted a long-running video from
    // zero for anyone joining or reloading mid-scene, which is the whole
    // property a persisted mix exists to provide.
    it("loads the video at the derived playhead, not the banked offset", async () => {
      setupMocks([youtubeChannel()]);

      await renderJoined("PLAYER");

      expect(youtubeOptions.enabled).toBe(true);
      expect(youtube.loadVideo).toHaveBeenCalledWith("dQw4w9WgXcQ", 30);
      expect(youtube.play).toHaveBeenCalled();
    });

    // The gesture is the thing being tested. An effect that runs a tick later
    // converges on the same state, but by then the browser may no longer count
    // the click as consent — so the join handler starts the player itself.
    it("starts the player from the join gesture", async () => {
      setupMocks([youtubeChannel()]);

      renderExpanded("PLAYER");
      expect(youtube.play).not.toHaveBeenCalled();

      await userEvent.click(
        screen.getByRole("button", { name: /Join the mix/ }),
      );

      expect(youtube.play).toHaveBeenCalled();
    });

    it("loads a paused channel at its banked offset", async () => {
      setupMocks([
        youtubeChannel({
          state: "PAUSED",
          startedAt: null,
          offsetSeconds: 42,
        }),
      ]);

      // Nothing is playing, so there is no "join the mix" prompt to press —
      // the panel only offers one when there is something to hear. Joining
      // through the play button is the writer's path to the same state.
      renderExpanded("STORYTELLER");
      await userEvent.click(screen.getByLabelText("Play Rain"));

      // Nothing is running, so the banked offset IS the playhead here.
      expect(youtube.loadVideo).toHaveBeenCalledWith("dQw4w9WgXcQ", 42);
    });

    // Re-anchoring has to happen without a reload: loadVideo restarts
    // playback from scratch, which is audible.
    it("re-anchors an already-loaded video with seekTo", async () => {
      setupMocks([youtubeChannel()]);

      await renderJoined("PLAYER");

      expect(youtube.seekTo).toHaveBeenCalledWith(30);
      expect(youtube.loadVideo).toHaveBeenCalledTimes(1);
    });

    it("pauses a paused YouTube channel", async () => {
      setupMocks([
        youtubeChannel({
          state: "PAUSED",
          startedAt: null,
        }),
      ]);

      renderExpanded("STORYTELLER");
      await userEvent.click(screen.getByLabelText("Play Rain"));

      expect(youtube.pause).toHaveBeenCalled();
      expect(youtube.play).not.toHaveBeenCalled();
    });

    // The mix level and the listener's own trim multiply into the iframe's
    // volume exactly as they do into an upload channel's element.volume.
    it("applies the mix level to the player's volume", async () => {
      setupMocks([youtubeChannel({ mixVolume: 0.5 })]);

      await renderJoined("PLAYER");

      expect(youtube.setVolume).toHaveBeenLastCalledWith(0.5);
    });

    it("pauses the player when there is no YouTube channel", async () => {
      setupMocks([channel()]);

      await renderJoined("PLAYER");

      expect(youtubeOptions.enabled).toBe(false);
      expect(youtube.loadVideo).not.toHaveBeenCalled();
      expect(youtube.pause).toHaveBeenCalled();
    });

    // A refused YouTube autoplay used to be silent in every sense: the player
    // never started, nothing set `blocked`, and the prompt the listener needed
    // was already gone because they had joined.
    it("re-offers the prompt when the player reports a block", async () => {
      setupMocks([youtubeChannel()]);

      await renderJoined("PLAYER");
      expect(
        screen.queryByRole("button", { name: /Enable sound/ }),
      ).not.toBeInTheDocument();

      act(() => youtubeOptions.onBlocked?.());

      expect(
        screen.getByRole("button", { name: /Enable sound/ }),
      ).toBeInTheDocument();
    });

    it("retries the player when the prompt is pressed again", async () => {
      setupMocks([youtubeChannel()]);

      await renderJoined("PLAYER");
      act(() => youtubeOptions.onBlocked?.());
      youtube.play.mockClear();

      await userEvent.click(
        screen.getByRole("button", { name: /Enable sound/ }),
      );

      expect(youtube.play).toHaveBeenCalled();
    });
  });
});

// A finished one-shot is still PLAYING as stored. Counting it offered "Join
// the mix" for a mix that was completely silent.
describe("SoundboardWidget with only a finished one-shot", () => {
  it("doesn't offer to join a silent mix", () => {
    setupMocks([
      channel({
        loop: false,
        durationSeconds: 3,
        startedAt: new Date(NOW - 60_000).toISOString(),
      }),
    ]);

    renderExpanded("PLAYER");

    expect(
      screen.queryByRole("button", { name: /Join the mix/ }),
    ).not.toBeInTheDocument();
  });
});
