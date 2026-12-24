import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  CampaignMemberRepository,
  NotFoundError,
  Session,
  SessionRepository,
  SessionStatus,
  SessionVisibility,
  UserId,
  ValidationError,
} from "@campaignos/domain";
import { SessionService } from "./SessionService";

function makeRepository(): SessionRepository {
  return {
    findById: vi.fn(),
    findByCampaign: vi.fn(),
    findMaxSessionNumber: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    attachAttendee: vi.fn(),
    detachAttendee: vi.fn(),
    listAttendeeUserIds: vi.fn(),
    findLatestDate: vi.fn().mockResolvedValue(null),
  };
}

function makeCampaignMemberRepository(): CampaignMemberRepository {
  return {
    listByCampaign: vi.fn(),
    findByCampaignAndUser: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    transferOwnership: vi.fn(),
  };
}

const createDto = {
  campaignId: "campaign-1",
  date: new Date("2024-01-01T00:00:00Z"),
};

describe("SessionService", () => {
  let repository: SessionRepository;
  let campaignMemberRepository: CampaignMemberRepository;
  let service: SessionService;

  beforeEach(() => {
    repository = makeRepository();
    campaignMemberRepository = makeCampaignMemberRepository();
    service = new SessionService(repository, campaignMemberRepository);
  });

  describe("createSession", () => {
    it("assigns sessionNumber 1 for the first session in a campaign", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);

      const session = await service.createSession(createDto);

      expect(session.SessionNumber).toBe(1);
      expect(repository.create).toHaveBeenCalledWith(session);
    });

    it("increments sessionNumber based on the current max", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(4);

      const session = await service.createSession(createDto);

      expect(session.SessionNumber).toBe(5);
    });

    // Two Storytellers logging a session at once both read max = 4 and pick 5;
    // the unique index refuses the second, which should get 6 rather than an
    // error neither of them caused.
    it("retries with the next number when a concurrent create took this one", async () => {
      vi.mocked(repository.findMaxSessionNumber)
        .mockResolvedValueOnce(4)
        .mockResolvedValueOnce(5)
        .mockResolvedValueOnce(5);
      vi.mocked(repository.create)
        .mockRejectedValueOnce(new ValidationError("taken"))
        .mockResolvedValueOnce(undefined);

      const session = await service.createSession(createDto);

      expect(session.SessionNumber).toBe(6);
      expect(repository.create).toHaveBeenCalledTimes(2);
    });

    it("surfaces a refusal that is not about the number", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(4);
      vi.mocked(repository.create).mockRejectedValue(
        new ValidationError("bad date"),
      );

      await expect(service.createSession(createDto)).rejects.toThrow(
        "bad date",
      );
      expect(repository.create).toHaveBeenCalledTimes(1);
    });

    it("gives up after three collisions", async () => {
      let max = 4;
      vi.mocked(repository.findMaxSessionNumber).mockImplementation(
        async () => max++,
      );
      vi.mocked(repository.create).mockRejectedValue(
        new ValidationError("taken"),
      );

      await expect(service.createSession(createDto)).rejects.toThrow("taken");
      expect(repository.create).toHaveBeenCalledTimes(3);
    });
  });

  describe("updateSession", () => {
    it("throws NotFoundError when the session does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.updateSession({ id: "missing" })).rejects.toThrow(
        NotFoundError,
      );
    });

    it("changes date and summary", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);
      vi.mocked(repository.findById).mockResolvedValue(session);

      const newDate = new Date("2024-03-01T00:00:00Z");
      const updated = await service.updateSession({
        id: session.Id.toString(),
        date: newDate,
        summary: "Updated summary",
      });

      expect(updated.Date).toBe(newDate);
      expect(updated.Summary).toBe("Updated summary");
      expect(repository.update).toHaveBeenCalledWith(session);
    });
  });

  describe("deleteSession", () => {
    it("throws NotFoundError when the session does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.deleteSession("missing")).rejects.toThrow(
        NotFoundError,
      );
      expect(repository.delete).not.toHaveBeenCalled();
    });

    it("deletes the session", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);
      vi.mocked(repository.findById).mockResolvedValue(session);

      await service.deleteSession(session.Id.toString());

      expect(repository.delete).toHaveBeenCalledWith(session.Id);
    });
  });

  describe("getSession", () => {
    it("throws NotFoundError when the session does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.getSession("missing")).rejects.toThrow(
        NotFoundError,
      );
    });

    it("returns the session when found", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);
      vi.mocked(repository.findById).mockResolvedValue(session);

      await expect(service.getSession(session.Id.toString())).resolves.toBe(
        session,
      );
    });
  });

  describe("findSession", () => {
    it("returns null when the session does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.findSession("missing")).resolves.toBeNull();
    });

    it("returns the session when found", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);
      vi.mocked(repository.findById).mockResolvedValue(session);

      await expect(service.findSession(session.Id.toString())).resolves.toBe(
        session,
      );
    });
  });

  describe("listSessions", () => {
    it("delegates to the repository", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const sessions: Session[] = [await service.createSession(createDto)];
      vi.mocked(repository.findByCampaign).mockResolvedValue(sessions);

      await expect(service.listSessions("campaign-1")).resolves.toBe(sessions);
      expect(repository.findByCampaign).toHaveBeenCalledWith(
        "campaign-1",
        null,
      );
    });

    // Narrowed inside the query so the list cap counts visible sessions only.
    it("narrows the query to a Player's view", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue([]);
      const userId = UserId.create();

      await service.listSessions("campaign-1", { userId, role: "PLAYER" });

      expect(repository.findByCampaign).toHaveBeenCalledWith(
        "campaign-1",
        userId.toString(),
      );
    });

    it("reads every session for the Storyteller tier", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue([]);

      await service.listSessions("campaign-1", {
        userId: UserId.create(),
        role: "CO_STORYTELLER",
      });

      expect(repository.findByCampaign).toHaveBeenCalledWith(
        "campaign-1",
        null,
      );
    });
  });

  describe("attachAttendee", () => {
    it("throws NotFoundError when the session does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.attachAttendee("missing", "user-1")).rejects.toThrow(
        NotFoundError,
      );
    });

    it("rejects a userId that is not a member of the session's campaign", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);
      vi.mocked(repository.findById).mockResolvedValue(session);
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(null);

      await expect(
        service.attachAttendee(session.Id.toString(), "user-1"),
      ).rejects.toThrow(ValidationError);
      expect(repository.attachAttendee).not.toHaveBeenCalled();
    });

    it("attaches the attendee when the user is a campaign member", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);
      vi.mocked(repository.findById).mockResolvedValue(session);
      const membership = CampaignMember.create({
        campaignId: "campaign-1",
        userId: UserId.fromString("user-1"),
        role: "PLAYER",
      });
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(membership);

      await service.attachAttendee(session.Id.toString(), "user-1");

      expect(repository.attachAttendee).toHaveBeenCalledWith(
        session.Id,
        "user-1",
      );
    });

    it("surfaces the repository's refusal when the member left after the membership read", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);
      vi.mocked(repository.findById).mockResolvedValue(session);
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(
        CampaignMember.create({
          campaignId: "campaign-1",
          userId: UserId.fromString("user-1"),
          role: "PLAYER",
        }),
      );
      vi.mocked(repository.attachAttendee).mockRejectedValue(
        new ValidationError("User is not a member of this session's campaign."),
      );

      await expect(
        service.attachAttendee(session.Id.toString(), "user-1"),
      ).rejects.toThrow("User is not a member of this session's campaign.");
    });
  });

  describe("detachAttendee", () => {
    it("throws NotFoundError when the session does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.detachAttendee("missing", "user-1")).rejects.toThrow(
        NotFoundError,
      );
    });

    it("delegates to the repository", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);
      vi.mocked(repository.findById).mockResolvedValue(session);

      await service.detachAttendee(session.Id.toString(), "user-1");

      expect(repository.detachAttendee).toHaveBeenCalledWith(
        session.Id,
        "user-1",
      );
    });
  });

  describe("listAttendeeUserIds", () => {
    it("delegates to the repository", async () => {
      vi.mocked(repository.listAttendeeUserIds).mockResolvedValue(["user-1"]);

      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);

      await expect(
        service.listAttendeeUserIds(session.Id.toString()),
      ).resolves.toEqual(["user-1"]);
    });
  });

  describe("startSession", () => {
    it("throws NotFoundError when the session does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.startSession("missing")).rejects.toThrow(
        NotFoundError,
      );
    });

    it("starts a NEW session and persists it", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);
      vi.mocked(repository.findById).mockResolvedValue(session);

      const started = await service.startSession(session.Id.toString());

      expect(started.Status).toBe(SessionStatus.IN_PROGRESS);
      expect(repository.update).toHaveBeenCalledWith(session);
    });

    it("propagates the domain error when the session cannot be started", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);
      session.start();
      vi.mocked(repository.findById).mockResolvedValue(session);

      await expect(service.startSession(session.Id.toString())).rejects.toThrow(
        ValidationError,
      );
    });
  });

  describe("pauseSession", () => {
    it("throws NotFoundError when the session does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.pauseSession("missing")).rejects.toThrow(
        NotFoundError,
      );
    });

    it("pauses an IN_PROGRESS session and persists it", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);
      session.start();
      vi.mocked(repository.findById).mockResolvedValue(session);

      const paused = await service.pauseSession(session.Id.toString());

      expect(paused.Status).toBe(SessionStatus.PAUSED);
      expect(repository.update).toHaveBeenCalledWith(session);
    });

    it("propagates the domain error when the session cannot be paused", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);
      vi.mocked(repository.findById).mockResolvedValue(session);

      await expect(service.pauseSession(session.Id.toString())).rejects.toThrow(
        ValidationError,
      );
    });
  });

  describe("finalizeSession", () => {
    it("throws NotFoundError when the session does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.finalizeSession("missing")).rejects.toThrow(
        NotFoundError,
      );
    });

    it("finalizes a session and persists it", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);
      vi.mocked(repository.findById).mockResolvedValue(session);

      const finalized = await service.finalizeSession(session.Id.toString());

      expect(finalized.Status).toBe(SessionStatus.FINALIZED);
      expect(repository.update).toHaveBeenCalledWith(session);
    });

    it("propagates the domain error when the session is already finalized", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);
      session.finalize();
      vi.mocked(repository.findById).mockResolvedValue(session);

      await expect(
        service.finalizeSession(session.Id.toString()),
      ).rejects.toThrow(ValidationError);
    });
  });

  describe("setVisibility", () => {
    it("throws NotFoundError when the session does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(
        service.setVisibility("missing", SessionVisibility.PRIVATE),
      ).rejects.toThrow(NotFoundError);
    });

    it("changes visibility and persists it", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);
      vi.mocked(repository.findById).mockResolvedValue(session);

      const updated = await service.setVisibility(
        session.Id.toString(),
        SessionVisibility.PRIVATE,
      );

      expect(updated.Visibility).toBe(SessionVisibility.PRIVATE);
      expect(repository.update).toHaveBeenCalledWith(session);
    });

    it("allows changing visibility on a finalized session", async () => {
      vi.mocked(repository.findMaxSessionNumber).mockResolvedValue(0);
      const session = await service.createSession(createDto);
      session.finalize();
      vi.mocked(repository.findById).mockResolvedValue(session);

      const updated = await service.setVisibility(
        session.Id.toString(),
        SessionVisibility.PRIVATE,
      );

      expect(updated.Visibility).toBe(SessionVisibility.PRIVATE);
      expect(updated.Status).toBe(SessionStatus.FINALIZED);
    });
  });

  describe("findLatestViewableSessionDate", () => {
    it("lets the Storyteller tier see every session", async () => {
      const userId = UserId.create();

      await service.findLatestViewableSessionDate("campaign-1", {
        userId,
        role: "CO_STORYTELLER",
      });

      expect(repository.findLatestDate).toHaveBeenCalledWith(
        "campaign-1",
        null,
      );
    });

    it("narrows a Player or Observer to what canViewSession lets them see", async () => {
      const userId = UserId.create();
      vi.mocked(repository.findLatestDate).mockResolvedValue(
        new Date("2024-01-01T00:00:00Z"),
      );

      await expect(
        service.findLatestViewableSessionDate("campaign-1", {
          userId,
          role: "OBSERVER",
        }),
      ).resolves.toEqual(new Date("2024-01-01T00:00:00Z"));
      expect(repository.findLatestDate).toHaveBeenCalledWith(
        "campaign-1",
        userId.toString(),
      );
    });
  });
});
