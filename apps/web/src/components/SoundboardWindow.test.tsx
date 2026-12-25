import { failQuery } from "../lib/failQueryStub";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery, useSubscription } from "urql";

import { SoundboardWindow } from "./SoundboardWindow";
import {
  AddSoundscapeChannelDocument,
  CampaignAudioLibraryUsageDocument,
  CampaignAudioTracksDocument,
  CampaignSoundscapeDocument,
  ClearSoundscapeDocument,
  DeleteAudioTrackDocument,
  OnSoundscapeChangedDocument,
  RemoveSoundscapeChannelDocument,
  RenameAudioTrackDocument,
  SeekSoundscapeChannelDocument,
  UpdateSoundscapeChannelDocument,
  UploadAudioTrackDocument,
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

vi.mock("../lib/CampaignContext", () => ({
  useCampaignContext: () => ({ campaignId: "camp-1" }),
}));

vi.mock("../lib/youtubePlayer", () => ({
  useYouTubePlayer: () => ({
    loadVideo: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    getCurrentTime: vi.fn(() => 0),
    getPlayerState: vi.fn(() => -1),
    setVolume: vi.fn(),
  }),
}));

const NOW = Date.parse("2026-06-01T12:00:00.000Z");

const mutations = {
  add: vi.fn().mockResolvedValue({ data: {} }),
  update: vi.fn().mockResolvedValue({ data: {} }),
  seek: vi.fn().mockResolvedValue({ data: {} }),
  remove: vi.fn().mockResolvedValue({ data: {} }),
  clear: vi.fn().mockResolvedValue({ data: {} }),
  upload: vi.fn().mockResolvedValue({ data: {} }),
  renameTrack: vi.fn().mockResolvedValue({ data: {} }),
  deleteTrack: vi.fn().mockResolvedValue({ data: {} }),
};

// Comfortably inside both caps, so a test that is not about the allowance
// does not have to think about it.
const USAGE = {
  trackCount: 3,
  totalBytes: 8 * 1024 * 1024,
  maxTracks: 50,
  maxBytes: 250 * 1024 * 1024,
};

function track(overrides: Record<string, unknown> = {}) {
  return {
    id: "track-1",
    name: "Tavern",
    url: "/uploads/camp-1/abc.mp3",
    fileName: "tavern.mp3",
    mimeType: "audio/mpeg",
    sizeBytes: 4096,
    durationSeconds: 128,
    ...overrides,
  };
}

function channel(overrides: Record<string, unknown> = {}) {
  return {
    id: "channel-1",
    source: "UPLOAD",
    trackId: "track-1",
    videoId: null,
    label: "Tavern",
    trackUrl: "/uploads/camp-1/abc.mp3",
    mixVolume: 0.8,
    loop: false,
    state: "PAUSED",
    offsetSeconds: 0,
    startedAt: null,
    durationSeconds: 128,
    ...overrides,
  };
}

function setupMocks({
  tracks = [track()],
  channels = [] as ReturnType<typeof channel>[],
  maxChannels = 8,
  usage = USAGE,
} = {}) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === CampaignAudioLibraryUsageDocument) {
      return [
        {
          data: { campaignAudioLibraryUsage: usage },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === CampaignAudioTracksDocument) {
      return [
        {
          data: { campaignAudioTracks: tracks },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === CampaignSoundscapeDocument) {
      return [
        {
          data: {
            campaignSoundscape: {
              campaignId: "camp-1",
              serverNow: new Date(NOW).toISOString(),
              maxChannels,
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

  const byDocument = new Map<unknown, unknown>([
    [AddSoundscapeChannelDocument, mutations.add],
    [UpdateSoundscapeChannelDocument, mutations.update],
    [SeekSoundscapeChannelDocument, mutations.seek],
    [RemoveSoundscapeChannelDocument, mutations.remove],
    [ClearSoundscapeDocument, mutations.clear],
    [UploadAudioTrackDocument, mutations.upload],
    [RenameAudioTrackDocument, mutations.renameTrack],
    [DeleteAudioTrackDocument, mutations.deleteTrack],
  ]);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    const fn = byDocument.get(document);

    if (!fn) {
      throw new Error("Unexpected mutation in test");
    }

    return [{ fetching: false, stale: false }, fn];
  }) as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  vi.setSystemTime(NOW);
});

describe("SoundboardWindow", () => {
  describe("library", () => {
    it("lists the campaign's tracks", () => {
      setupMocks({ tracks: [track(), track({ id: "t2", name: "Rain" })] });

      render(<SoundboardWindow />);

      expect(screen.getByText("Tavern")).toBeInTheDocument();
      expect(screen.getByText("Rain")).toBeInTheDocument();
    });

    it("prompts for an upload when the library is empty", () => {
      setupMocks({ tracks: [] });

      render(<SoundboardWindow />);

      expect(screen.getByText("No tracks yet")).toBeInTheDocument();
    });

    it("adds a track to the mix", async () => {
      setupMocks();

      render(<SoundboardWindow />);
      await userEvent.click(screen.getByLabelText("Add Tavern to the mix"));

      expect(mutations.add).toHaveBeenCalledWith({
        input: {
          campaignId: "camp-1",
          source: "UPLOAD",
          trackId: "track-1",
        },
      });
    });

    describe("rename", () => {
      it("renames a track on Enter", async () => {
        setupMocks();

        render(<SoundboardWindow />);
        await userEvent.click(screen.getByLabelText("Rename Tavern"));
        await userEvent.clear(screen.getByLabelText("Rename Tavern"));
        await userEvent.type(
          screen.getByLabelText("Rename Tavern"),
          "Tavern — night{Enter}",
        );

        expect(mutations.renameTrack).toHaveBeenCalledWith({
          id: "track-1",
          name: "Tavern — night",
        });
      });

      it("renames a track from the check", async () => {
        setupMocks();

        render(<SoundboardWindow />);
        await userEvent.click(screen.getByLabelText("Rename Tavern"));
        await userEvent.clear(screen.getByLabelText("Rename Tavern"));
        await userEvent.type(screen.getByLabelText("Rename Tavern"), "Docks");
        await userEvent.click(screen.getByLabelText("Save Rename Tavern"));

        expect(mutations.renameTrack).toHaveBeenCalledWith({
          id: "track-1",
          name: "Docks",
        });
      });

      it("backs out on Escape", async () => {
        setupMocks();

        render(<SoundboardWindow />);
        await userEvent.click(screen.getByLabelText("Rename Tavern"));
        await userEvent.type(screen.getByLabelText("Rename Tavern"), "x");
        await userEvent.keyboard("{Escape}");

        expect(mutations.renameTrack).not.toHaveBeenCalled();
        expect(screen.getByText("Tavern")).toBeInTheDocument();
      });

      // A blank name is refused by the domain, so committing one would be a
      // round trip that could only fail.
      it("does not send an empty name", async () => {
        setupMocks();

        render(<SoundboardWindow />);
        await userEvent.click(screen.getByLabelText("Rename Tavern"));
        await userEvent.clear(screen.getByLabelText("Rename Tavern"));
        await userEvent.keyboard("{Enter}");

        expect(mutations.renameTrack).not.toHaveBeenCalled();
      });
    });

    describe("allowance", () => {
      // The whole reason campaignAudioLibraryUsage exists: the headroom is
      // readable before an upload is refused rather than after.
      it("reads out both halves of the allowance", () => {
        setupMocks();

        render(<SoundboardWindow />);

        expect(
          screen.getByText("3 of 50 tracks · 8.0 MB of 250.0 MB"),
        ).toBeInTheDocument();
      });

      it("refuses a file that would not fit, without a round trip", async () => {
        setupMocks({
          usage: { ...USAGE, totalBytes: USAGE.maxBytes - 1024 },
        });

        render(<SoundboardWindow />);
        await userEvent.upload(
          screen.getByLabelText("Upload an audio track"),
          new File(["x".repeat(4096)], "rain.mp3", { type: "audio/mpeg" }),
        );

        expect(mutations.upload).not.toHaveBeenCalled();
        expect(screen.getByText(/over its size limit/)).toBeInTheDocument();
      });

      it("refuses an upload once the track count is spent", async () => {
        setupMocks({ usage: { ...USAGE, trackCount: USAGE.maxTracks } });

        render(<SoundboardWindow />);
        await userEvent.upload(
          screen.getByLabelText("Upload an audio track"),
          new File(["x"], "rain.mp3", { type: "audio/mpeg" }),
        );

        expect(mutations.upload).not.toHaveBeenCalled();
        expect(
          screen.getByText(/maximum number of tracks/),
        ).toBeInTheDocument();
      });
    });

    it("deletes a track from the library", async () => {
      setupMocks();

      render(<SoundboardWindow />);
      await userEvent.click(
        screen.getByLabelText("Delete Tavern from the library"),
      );

      expect(mutations.deleteTrack).toHaveBeenCalledWith({ id: "track-1" });
    });
  });

  describe("mix", () => {
    it("says the mix is empty before anything is added", () => {
      setupMocks();

      render(<SoundboardWindow />);

      expect(
        screen.getByText(
          "Nothing in the mix. Add a track from the library below.",
        ),
      ).toBeInTheDocument();
    });

    it("sets a channel's level for the table", () => {
      setupMocks({ channels: [channel()] });

      render(<SoundboardWindow />);
      // fireEvent rather than userEvent: dragging a range input is not
      // something userEvent models, and the value is what matters here.
      const fader = screen.getByLabelText("Tavern level for the table");

      fireEvent.change(fader, { target: { value: "0.25" } });
      fireEvent.pointerUp(fader);

      expect(mutations.update).toHaveBeenCalledWith({
        input: { id: "channel-1", mixVolume: 0.25 },
      });
    });

    // Every soundscape mutation re-reads the mix and pushes the whole thing
    // to every member, so a fader bound straight to `change` turned one slow
    // drag into dozens of broadcasts at everyone else's browser.
    it("does not level the table on every pixel of a drag", () => {
      setupMocks({ channels: [channel()] });

      render(<SoundboardWindow />);
      const fader = screen.getByLabelText("Tavern level for the table");

      fireEvent.change(fader, { target: { value: "0.5" } });
      fireEvent.change(fader, { target: { value: "0.4" } });
      fireEvent.change(fader, { target: { value: "0.25" } });

      expect(mutations.update).not.toHaveBeenCalled();

      fireEvent.pointerUp(fader);

      expect(mutations.update).toHaveBeenCalledTimes(1);
      expect(mutations.update).toHaveBeenCalledWith({
        input: { id: "channel-1", mixVolume: 0.25 },
      });
    });

    describe("seek", () => {
      it("moves the playhead for the table on release", () => {
        setupMocks({ channels: [channel()] });

        render(<SoundboardWindow />);
        const scrubber = screen.getByLabelText("Tavern position for the table");

        fireEvent.change(scrubber, { target: { value: "64" } });
        expect(mutations.seek).not.toHaveBeenCalled();

        fireEvent.pointerUp(scrubber);

        expect(mutations.seek).toHaveBeenCalledWith({
          id: "channel-1",
          positionSeconds: 64,
        });
      });

      // A range input is arrow-key operable and a keyboard user fires no
      // pointer event at all, so the release has to be caught both ways.
      it("commits a keyboard adjustment on key up", () => {
        setupMocks({ channels: [channel()] });

        render(<SoundboardWindow />);
        const scrubber = screen.getByLabelText("Tavern position for the table");

        fireEvent.change(scrubber, { target: { value: "3" } });
        fireEvent.keyUp(scrubber, { key: "ArrowRight" });

        expect(mutations.seek).toHaveBeenCalledWith({
          id: "channel-1",
          positionSeconds: 3,
        });
      });

      it("reads the playhead out against the track's length", () => {
        setupMocks({
          channels: [
            channel({
              state: "PLAYING",
              startedAt: new Date(NOW - 30_000).toISOString(),
            }),
          ],
        });

        render(<SoundboardWindow />);

        // 30s into a 128s track.
        expect(screen.getByText("0:30 / 2:08")).toBeInTheDocument();
      });

      // The server never learns a video's length, so there is no end to
      // scrub against. Play, pause and level still apply.
      it("offers none for a YouTube channel", () => {
        setupMocks({
          channels: [
            channel({
              source: "YOUTUBE",
              trackId: null,
              trackUrl: null,
              videoId: "dQw4w9WgXcQ",
              label: "Bed",
              durationSeconds: null,
            }),
          ],
        });

        render(<SoundboardWindow />);

        expect(
          screen.queryByLabelText("Bed position for the table"),
        ).not.toBeInTheDocument();
        expect(
          screen.getByLabelText("Bed level for the table"),
        ).toBeInTheDocument();
      });
    });

    it("toggles loop", async () => {
      setupMocks({ channels: [channel()] });

      render(<SoundboardWindow />);
      await userEvent.click(screen.getByRole("checkbox"));

      expect(mutations.update).toHaveBeenCalledWith({
        input: { id: "channel-1", loop: true },
      });
    });

    // A channel's label is copied from the track when it was added and is
    // deliberately not re-joined on read, so this is the only way to retitle
    // a layer for the scene it is in.
    it("relabels a channel without touching the library", async () => {
      setupMocks({ channels: [channel()] });

      render(<SoundboardWindow />);
      await userEvent.click(screen.getByLabelText("Rename Tavern in the mix"));
      await userEvent.clear(screen.getByLabelText("Rename Tavern in the mix"));
      await userEvent.type(
        screen.getByLabelText("Rename Tavern in the mix"),
        "Docks at night{Enter}",
      );

      expect(mutations.update).toHaveBeenCalledWith({
        input: { id: "channel-1", label: "Docks at night" },
      });
      expect(mutations.renameTrack).not.toHaveBeenCalled();
    });

    it("removes a channel", async () => {
      setupMocks({ channels: [channel()] });

      render(<SoundboardWindow />);
      await userEvent.click(
        screen.getByLabelText("Remove Tavern from the mix"),
      );

      expect(mutations.remove).toHaveBeenCalledWith({ id: "channel-1" });
    });

    it("clears the whole mix", async () => {
      setupMocks({ channels: [channel()] });

      render(<SoundboardWindow />);
      await userEvent.click(screen.getByRole("button", { name: "Clear all" }));

      expect(mutations.clear).toHaveBeenCalledWith({ campaignId: "camp-1" });
    });

    // Better to disable "add" at the limit than to let the DM discover it
    // through a server error mid-scene.
    it("disables adding once the mix is full", () => {
      setupMocks({
        channels: Array.from({ length: 8 }, (_, index) =>
          channel({ id: `channel-${index}` }),
        ),
        maxChannels: 8,
      });

      render(<SoundboardWindow />);

      expect(screen.getByLabelText("Add Tavern to the mix")).toBeDisabled();
      expect(
        screen.getByText(/The mix is full \(8 channels\)/),
      ).toBeInTheDocument();
    });
  });

  describe("YouTube", () => {
    it("adds a channel from a pasted URL", async () => {
      setupMocks();

      render(<SoundboardWindow />);
      await userEvent.type(
        screen.getByLabelText("YouTube URL"),
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      );
      await userEvent.click(screen.getByRole("button", { name: "Add" }));

      expect(mutations.add).toHaveBeenCalledWith({
        input: {
          campaignId: "camp-1",
          source: "YOUTUBE",
          videoId: "dQw4w9WgXcQ",
        },
      });
    });

    it("clears the URL once added, and keeps it when the server refuses", async () => {
      setupMocks();
      render(<SoundboardWindow />);
      const field = screen.getByLabelText("YouTube URL");
      const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

      mutations.add.mockResolvedValueOnce({
        error: { message: "Only one YouTube channel at a time." },
      });
      await userEvent.type(field, url);
      await userEvent.click(screen.getByRole("button", { name: "Add" }));
      expect(field).toHaveValue(url);

      await userEvent.click(screen.getByRole("button", { name: "Add" }));
      expect(field).toHaveValue("");
    });

    it("reports an unparseable URL without calling the server", async () => {
      setupMocks();

      render(<SoundboardWindow />);
      await userEvent.type(
        screen.getByLabelText("YouTube URL"),
        "https://example.com/not-a-video",
      );
      await userEvent.click(screen.getByRole("button", { name: "Add" }));

      expect(mutations.add).not.toHaveBeenCalled();
      expect(
        screen.getByText("That doesn't look like a YouTube video URL."),
      ).toBeInTheDocument();
    });
  });
});

describe("SoundboardWindow — a library that fails to load", () => {
  it("says so instead of claiming there are no tracks", () => {
    setupMocks();
    failQuery(CampaignAudioTracksDocument);
    render(<SoundboardWindow />);

    expect(screen.getByText("Couldn't load the library")).toBeInTheDocument();
    expect(screen.queryByText("No tracks yet")).not.toBeInTheDocument();
  });
});
