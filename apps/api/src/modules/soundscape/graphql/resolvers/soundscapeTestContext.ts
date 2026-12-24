import { vi } from "vitest";
import {
  AudioTrack,
  CampaignMember,
  CampaignRole,
  User,
} from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { AudioTrackService } from "../../application/AudioTrackService";
import type { SoundscapeService } from "../../application/SoundscapeService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

export const authenticatedUser = User.create({
  email: "storyteller@example.com",
  password: "hashed-password-placeholder",
});

export function makeAudioTrackService(): AudioTrackService {
  return {
    uploadTrack: vi.fn(),
    getTrack: vi.fn(),
    listByCampaign: vi.fn().mockResolvedValue([]),
    usageForCampaign: vi
      .fn()
      .mockResolvedValue({ trackCount: 2, totalBytes: 4096 }),
    renameTrack: vi.fn(),
    deleteTrack: vi.fn(),
  } as unknown as AudioTrackService;
}

export function makeSoundscapeService(): SoundscapeService {
  return {
    listChannels: vi.fn().mockResolvedValue([]),
    getChannel: vi.fn(),
    addChannel: vi.fn(),
    updateChannel: vi.fn(),
    playChannel: vi.fn(),
    pauseChannel: vi.fn(),
    seekChannel: vi.fn(),
    removeChannel: vi.fn(),
    clearMix: vi.fn().mockResolvedValue(0),
    // Zero by default: no channel was playing the deleted track. (The delete
    // still publishes — see deleteAudioTrack — since an add racing it can
    // have lost a channel to the FK cascade.)
    removeChannelsForTrack: vi.fn().mockResolvedValue(0),
  } as unknown as SoundscapeService;
}

/**
 * Membership is answered per campaign id, so a caller can hold a role in one
 * campaign and none in another — the shape the cross-campaign guard tests
 * need.
 */
export function makeContext(
  audioTrackService: AudioTrackService,
  rolesByCampaign: Record<string, CampaignRole>,
  currentUser: User | null = authenticatedUser,
  soundscapeService: SoundscapeService = makeSoundscapeService(),
): GraphQLContext {
  const campaignMemberService = {
    getMembership: vi.fn(async (campaignId: string) => {
      const role = rolesByCampaign[campaignId];

      return role
        ? CampaignMember.create({
            campaignId,
            userId: authenticatedUser.Id,
            role,
          })
        : null;
    }),
  } as unknown as CampaignMemberService;

  return {
    // Always-allow limiter: throttling has its own tests
    // (graphql/rateLimitGuard.test.ts, graphql/rateLimit.test.ts).
    clientIp: "127.0.0.1",
    rateLimiter: {
      consume: vi.fn().mockResolvedValue({ allowed: true, retryAfterMs: 0 }),
    },
    audioTrackService,
    soundscapeService,
    pubSub: { publish: vi.fn(), subscribe: vi.fn() },
    campaignMemberService,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
    currentUser,
  } as unknown as GraphQLContext;
}

export function makeTrack(campaignId = "campaign-1"): AudioTrack {
  return AudioTrack.create({
    campaignId,
    name: "Tavern",
    url: `/uploads/${campaignId}/track.mp3`,
    fileName: "tavern.mp3",
    mimeType: "audio/mpeg",
    sizeBytes: 4096,
    durationSeconds: 128,
  });
}
