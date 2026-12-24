import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  Campaign,
  CampaignRepository,
  CampaignTheme,
  CampaignThemeRepository,
} from "@campaignos/domain";
import { Plugin } from "@campaignos/plugin-sdk";
import {
  createPluginRegistry,
  PluginRegistry,
} from "@campaignos/plugin-runtime";
import {
  CampaignThemeFileStore,
  CampaignThemeService,
} from "./CampaignThemeService";

const lanternStub: Plugin = {
  manifest: {
    id: "lanternfall",
    name: "Lanternfall",
    version: "1.0.0",
  },
  themes: [
    {
      key: "lantern-dusk",
      label: "1920s — Art Deco",
      swatch: "#B8902E",
      supportsColorScheme: ["light", "dark"],
    },
  ],
  timerSoundPacks: [{ key: "lantern-bell", label: "Bell" }],
};

function makePluginRegistry(): PluginRegistry {
  return createPluginRegistry([lanternStub]);
}

function makeRepository(): CampaignThemeRepository {
  const repository = {
    findByCampaign: vi.fn(),
    upsert: vi.fn(),
    // The real one runs this under a lock; here it is read, mutate, write.
    modify: vi.fn(
      async (
        campaignId: string,
        mutate: (current: CampaignTheme | null) => CampaignTheme,
      ) => {
        const next = mutate(
          (await repository.findByCampaign(campaignId)) ?? null,
        );
        await repository.upsert(next);
        return next;
      },
    ),
  };
  return repository;
}

function makeFileStore(): CampaignThemeFileStore {
  return { delete: vi.fn() };
}

function makeCampaignRepository(): CampaignRepository {
  return {
    findById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    archive: vi.fn(),
    listCampaigns: vi.fn(),
    listScenarios: vi.fn(),
  };
}

describe("CampaignThemeService", () => {
  let repository: CampaignThemeRepository;
  let fileStore: CampaignThemeFileStore;
  let pluginRegistry: PluginRegistry;
  let campaignRepository: CampaignRepository;
  let service: CampaignThemeService;

  beforeEach(() => {
    repository = makeRepository();
    fileStore = makeFileStore();
    pluginRegistry = makePluginRegistry();
    campaignRepository = makeCampaignRepository();
    // Matches lanternStub's manifest id, so tests that only care about the
    // built-in-vs-unknown distinction aren't also exercising the
    // campaign-system gate; the gate's own tests override this.
    vi.mocked(campaignRepository.findById).mockResolvedValue(
      Campaign.create({ name: "Table", systemId: "lanternfall" }),
    );
    service = new CampaignThemeService(
      repository,
      fileStore,
      pluginRegistry,
      campaignRepository,
    );
  });

  describe("setPreset", () => {
    it("accepts a built-in preset key", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue(null);

      const theme = await service.setPreset("campaign-1", "midnight");

      expect(theme.PresetKey).toBe("midnight");
      expect(repository.upsert).toHaveBeenCalledWith(theme);
    });

    // Built-in presets never touch the campaign system gate — no plugin
    // owns them, so there's nothing to compare systemId against.
    it("accepts a built-in preset key even when the campaign has no declared system", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue(null);
      vi.mocked(campaignRepository.findById).mockResolvedValue(
        Campaign.create({ name: "Table", systemId: null }),
      );

      const theme = await service.setPreset("campaign-1", "midnight");

      expect(theme.PresetKey).toBe("midnight");
      expect(campaignRepository.findById).not.toHaveBeenCalled();
    });

    it("accepts a plugin-contributed preset key when the campaign declares that plugin's system", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue(null);

      const theme = await service.setPreset("campaign-1", "lantern-dusk");

      expect(theme.PresetKey).toBe("lantern-dusk");
    });

    it("rejects a plugin-contributed preset key when the campaign has no declared system", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue(null);
      vi.mocked(campaignRepository.findById).mockResolvedValue(
        Campaign.create({ name: "Table", systemId: null }),
      );

      await expect(
        service.setPreset("campaign-1", "lantern-dusk"),
      ).rejects.toThrow('Unknown theme preset "lantern-dusk"');
      expect(repository.upsert).not.toHaveBeenCalled();
    });

    it("rejects a plugin-contributed preset key when the campaign declares a different system", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue(null);
      vi.mocked(campaignRepository.findById).mockResolvedValue(
        Campaign.create({ name: "Table", systemId: "otherworld" }),
      );

      await expect(
        service.setPreset("campaign-1", "lantern-dusk"),
      ).rejects.toThrow('Unknown theme preset "lantern-dusk"');
    });

    it("rejects an unknown preset key", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue(null);

      await expect(
        service.setPreset("campaign-1", "made-up-preset"),
      ).rejects.toThrow('Unknown theme preset "made-up-preset"');
      expect(repository.upsert).not.toHaveBeenCalled();
    });

    it("changes the preset on an existing theme", async () => {
      const existing = CampaignTheme.create({ campaignId: "campaign-1" });
      vi.mocked(repository.findByCampaign).mockResolvedValue(existing);

      const theme = await service.setPreset("campaign-1", "forest");

      expect(theme).toBe(existing);
      expect(theme.PresetKey).toBe("forest");
    });
  });

  describe("setTimerSoundKey", () => {
    it("accepts a built-in style key without consulting the campaign", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue(null);

      const theme = await service.setTimerSoundKey("campaign-1", "wood");

      expect(theme.TimerSoundKey).toBe("wood");
      expect(campaignRepository.findById).not.toHaveBeenCalled();
      expect(repository.upsert).toHaveBeenCalledWith(theme);
    });

    it("accepts a plugin pack key when the campaign declares that plugin's system", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue(null);

      const theme = await service.setTimerSoundKey(
        "campaign-1",
        "lantern-bell",
      );

      expect(theme.TimerSoundKey).toBe("lantern-bell");
    });

    it("rejects a plugin pack key when the campaign has no declared system", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue(null);
      vi.mocked(campaignRepository.findById).mockResolvedValue(
        Campaign.create({ name: "Table", systemId: null }),
      );

      await expect(
        service.setTimerSoundKey("campaign-1", "lantern-bell"),
      ).rejects.toThrow('Unknown timer sound style "lantern-bell"');
      expect(repository.upsert).not.toHaveBeenCalled();
    });

    it("rejects a plugin pack key when the campaign declares a different system", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue(null);
      vi.mocked(campaignRepository.findById).mockResolvedValue(
        Campaign.create({ name: "Table", systemId: "otherworld" }),
      );

      await expect(
        service.setTimerSoundKey("campaign-1", "lantern-bell"),
      ).rejects.toThrow('Unknown timer sound style "lantern-bell"');
    });

    it("rejects an unknown style key", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue(null);

      await expect(
        service.setTimerSoundKey("campaign-1", "made-up-style"),
      ).rejects.toThrow('Unknown timer sound style "made-up-style"');
      expect(repository.upsert).not.toHaveBeenCalled();
    });

    it("changes the style on an existing theme, preserving its preset", async () => {
      const existing = CampaignTheme.create({
        campaignId: "campaign-1",
        presetKey: "forest",
      });
      vi.mocked(repository.findByCampaign).mockResolvedValue(existing);

      const theme = await service.setTimerSoundKey("campaign-1", "chime");

      expect(theme).toBe(existing);
      expect(theme.TimerSoundKey).toBe("chime");
      expect(theme.PresetKey).toBe("forest");
    });

    it("creates the theme row when none exists yet", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue(null);

      const theme = await service.setTimerSoundKey("campaign-1", "chime");

      expect(theme.CampaignId).toBe("campaign-1");
      expect(theme.TimerSoundKey).toBe("chime");
      expect(repository.upsert).toHaveBeenCalledWith(theme);
    });
  });

  describe("background image file cleanup", () => {
    const image = (url: string) => ({
      campaignId: "campaign-1",
      url,
      fileName: "bg.png",
      mimeType: "image/png",
      sizeBytes: 10,
      width: 16,
      height: 9,
    });

    function themeWithBackground(url: string): CampaignTheme {
      const theme = CampaignTheme.create({ campaignId: "campaign-1" });
      theme.replaceBackgroundImage(image(url));
      return theme;
    }

    it("keeps the new background when deleting the old file fails", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue(
        themeWithBackground("/uploads/campaign-1/old.png"),
      );
      vi.mocked(fileStore.delete).mockRejectedValue(
        Object.assign(new Error("EACCES"), { code: "EACCES" }),
      );
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      const theme = await service.uploadBackgroundImage(
        image("/uploads/campaign-1/new.png"),
      );

      expect(theme.BackgroundImage?.url).toBe("/uploads/campaign-1/new.png");
      expect(fileStore.delete).toHaveBeenCalledWith(
        "/uploads/campaign-1/old.png",
      );
      errorSpy.mockRestore();
    });

    it("still clears the background when deleting its file fails", async () => {
      const existing = themeWithBackground("/uploads/campaign-1/old.png");
      vi.mocked(repository.findByCampaign).mockResolvedValue(existing);
      vi.mocked(fileStore.delete).mockRejectedValue(new Error("EIO"));
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      await expect(
        service.deleteBackgroundImage("campaign-1"),
      ).resolves.toBeUndefined();
      expect(existing.BackgroundImage).toBeNull();
      errorSpy.mockRestore();
    });
  });
});
