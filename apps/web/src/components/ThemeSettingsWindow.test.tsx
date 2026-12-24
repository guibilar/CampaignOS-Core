import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { ThemeSettingsWindow } from "./ThemeSettingsWindow";
import {
  CampaignDocument,
  CampaignThemeDocument,
  MeDocument,
  SetCampaignThemePresetDocument,
  SetCampaignTimerSoundStyleDocument,
  UploadCampaignBackgroundImageDocument,
} from "../gql/graphql";
import { previewTimerCompleteSound } from "../lib/timerSound";

// jsdom has no Audio — mock the module, not the DOM API, same as
// TimersWindow.test.tsx.
vi.mock("../lib/timerSound", () => ({
  previewTimerCompleteSound: vi.fn(),
}));

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn(), useMutation: vi.fn() };
});

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useParams: () => ({ id: "camp-1" }) };
});

function theme(
  presetKey: string,
  updatedAt: string,
  timerSoundKey = "default",
) {
  return {
    campaignTheme: {
      campaignId: "camp-1",
      presetKey,
      timerSoundKey,
      backgroundImage: null,
      updatedAt,
    },
  };
}

function renderWindow() {
  return render(
    <MemoryRouter>
      <ThemeSettingsWindow />
    </MemoryRouter>,
  );
}

describe("ThemeSettingsWindow", () => {
  it("REPRO: a slow response from before the pick can't clobber it after it lands", async () => {
    let refetchData = theme("default", "2026-07-25T10:00:00.000Z");
    const refetch = vi.fn();
    vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
      if (args.query === CampaignThemeDocument) {
        return [
          { data: refetchData, fetching: false, error: undefined },
          refetch,
        ];
      }
      if (args.query === MeDocument || args.query === CampaignDocument) {
        // useCampaignContext's provider-less fallback — this window only
        // reads campaignId from it, so empty results are fine.
        return [
          { data: undefined, fetching: false, error: undefined },
          vi.fn(),
        ];
      }
      throw new Error("unexpected query");
    }) as never);

    vi.mocked(useMutation).mockImplementation(((query: unknown) => {
      if (query === SetCampaignThemePresetDocument) {
        return [
          { fetching: false, error: undefined },
          vi.fn().mockResolvedValue({
            data: {
              setCampaignThemePreset: {
                campaignId: "camp-1",
                presetKey: "midnight",
                updatedAt: "2026-07-25T10:00:05.000Z",
              },
            },
          }),
        ];
      }
      return [{ fetching: false, error: undefined }, vi.fn()];
    }) as never);

    const { rerender } = renderWindow();
    const user = userEvent.setup();
    await user.click(screen.getByText("Midnight"));

    expect(screen.getByRole("button", { name: "Midnight" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // A slower response dispatched before the click (the initial mount
    // fetch, or an overlapping manual refresh) finally resolves, carrying
    // the pre-mutation snapshot it fetched.
    refetchData = theme("default", "2026-07-25T10:00:00.000Z");
    rerender(
      <MemoryRouter>
        <ThemeSettingsWindow />
      </MemoryRouter>,
    );

    expect(screen.getByRole("button", { name: "Midnight" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  describe("timer sounds", () => {
    // One stable data object per setup — the window re-accepts the theme
    // whenever `data`'s identity changes (same note as the upload test).
    function setupSoundMocks({
      systemId = null as string | null,
      timerSoundKey = "default",
    } = {}) {
      const data = theme("default", "2026-07-25T10:00:00.000Z", timerSoundKey);
      const campaignData = { campaign: { id: "camp-1", systemId } };
      const setTimerSound = vi.fn().mockResolvedValue({
        data: {
          setCampaignTimerSoundStyle: {
            campaignId: "camp-1",
            presetKey: "default",
            timerSoundKey: "wood",
            updatedAt: "2026-07-25T10:00:05.000Z",
          },
        },
      });

      vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
        if (args.query === CampaignThemeDocument) {
          return [{ data, fetching: false, error: undefined }, vi.fn()];
        }
        if (args.query === CampaignDocument) {
          return [
            { data: campaignData, fetching: false, error: undefined },
            vi.fn(),
          ];
        }
        return [
          { data: undefined, fetching: false, error: undefined },
          vi.fn(),
        ];
      }) as never);

      vi.mocked(useMutation).mockImplementation(((query: unknown) =>
        query === SetCampaignTimerSoundStyleDocument
          ? [{ fetching: false, error: undefined }, setTimerSound]
          : [{ fetching: false, error: undefined }, vi.fn()]) as never);

      return { setTimerSound };
    }

    it("offers only the built-in styles to a campaign with no system", () => {
      setupSoundMocks({ systemId: null });
      renderWindow();

      for (const label of ["Classic", "Wood", "Chime"]) {
        expect(screen.getByText(label)).toBeInTheDocument();
      }
      expect(screen.queryByText("Watch bell")).not.toBeInTheDocument();
    });

    it("shows the default as active when the stored keys belong to another system", () => {
      // A campaign switched off Lanternfall before the server reset its
      // theme: the desktop already falls back to the defaults, and the
      // picker has to say so rather than mark nothing selected.
      setupSoundMocks({ systemId: null, timerSoundKey: "lantern-bell" });
      renderWindow();

      expect(screen.getByRole("button", { name: /^Classic/ })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    it("adds the plugin's pack on a Lanternfall campaign", () => {
      setupSoundMocks({ systemId: "lanternfall" });
      renderWindow();

      expect(screen.getByText("Watch bell")).toBeInTheDocument();
    });

    it("selects a style through the mutation and marks it active", async () => {
      const { setTimerSound } = setupSoundMocks();
      renderWindow();
      const user = userEvent.setup();

      await user.click(screen.getByText("Wood"));

      expect(setTimerSound).toHaveBeenCalledWith({
        campaignId: "camp-1",
        timerSoundKey: "wood",
      });
      expect(screen.getByRole("button", { name: /^Wood/ })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    it("does not re-fire the mutation for the already-active style", async () => {
      const { setTimerSound } = setupSoundMocks({ timerSoundKey: "wood" });
      renderWindow();
      const user = userEvent.setup();

      await user.click(screen.getByText("Wood"));

      expect(setTimerSound).not.toHaveBeenCalled();
    });

    it("previews a style's time's-up cue without selecting it", async () => {
      const { setTimerSound } = setupSoundMocks();
      renderWindow();
      const user = userEvent.setup();

      await user.click(
        screen.getByRole("button", { name: "Preview Chime time's-up sound" }),
      );

      expect(previewTimerCompleteSound).toHaveBeenCalledWith("chime");
      expect(setTimerSound).not.toHaveBeenCalled();
    });
  });

  it("crops a picked background before uploading it", async () => {
    const uploadBackgroundImage = vi.fn().mockResolvedValue({
      data: {
        uploadCampaignBackgroundImage: {
          campaignId: "camp-1",
          presetKey: "default",
          backgroundImage: {
            url: "/uploads/camp-1/bg.png",
            fileName: "bg.png",
            width: 1920,
            height: 1080,
          },
          updatedAt: "2026-07-25T10:00:05.000Z",
        },
      },
    });
    // One stable object across every render: the window re-accepts the
    // theme whenever `data`'s identity changes, so a fresh literal per call
    // would loop it forever.
    const data = theme("default", "2026-07-25T10:00:00.000Z");
    const refetch = vi.fn();
    vi.mocked(useQuery).mockImplementation((() => [
      { data, fetching: false, error: undefined },
      refetch,
    ]) as never);
    vi.mocked(useMutation).mockImplementation(((query: unknown) =>
      query === UploadCampaignBackgroundImageDocument
        ? [{ fetching: false, error: undefined }, uploadBackgroundImage]
        : [{ fetching: false, error: undefined }, vi.fn()]) as never);

    renderWindow();
    const user = userEvent.setup();
    const file = new File(["bytes"], "bg.png", { type: "image/png" });

    await user.upload(
      document.querySelector('input[type="file"]') as HTMLInputElement,
      file,
    );

    expect(screen.getByRole("heading", { name: "Crop image" })).toBeVisible();
    expect(uploadBackgroundImage).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Use original" }));

    expect(uploadBackgroundImage).toHaveBeenCalledWith({
      campaignId: "camp-1",
      file,
    });
  });
});
