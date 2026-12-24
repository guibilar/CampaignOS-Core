import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CampaignTimer,
  CampaignTimerRepository,
  NotFoundError,
} from "@campaignos/domain";
import { CampaignTimerService } from "./CampaignTimerService";

const T0 = new Date("2026-01-01T12:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

function makeRepository(): CampaignTimerRepository {
  const repo = {
    findById: vi.fn(),
    findByCampaign: vi.fn(),
    findRoundTimerByCampaign: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    // Same observable contract as the Prisma implementation, minus the lock:
    // load, mutate, save only if mutate did not throw.
    modify: vi.fn(async (id, mutate) => {
      const timer = await repo.findById(id);
      if (!timer) {
        return null;
      }
      mutate(timer);
      await repo.update(timer);
      return timer;
    }),
    delete: vi.fn(),
  } as unknown as CampaignTimerRepository;
  return repo;
}

function countdown(durationSeconds = 60): CampaignTimer {
  return CampaignTimer.create({
    campaignId: "campaign-1",
    label: "Ritual",
    mode: "COUNTDOWN",
    durationSeconds,
  });
}

let repository: CampaignTimerRepository;
let service: CampaignTimerService;

beforeEach(() => {
  repository = makeRepository();
  service = new CampaignTimerService(repository);
});

describe("getTimer", () => {
  it("throws NotFound for an unknown id", async () => {
    vi.mocked(repository.findById).mockResolvedValue(null);

    await expect(service.getTimer("missing")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe("createTimer", () => {
  it("persists a new timer", async () => {
    const timer = await service.createTimer({
      campaignId: "campaign-1",
      label: "Break",
      mode: "STOPWATCH",
    });

    expect(repository.create).toHaveBeenCalledWith(timer);
    expect(timer.Label).toBe("Break");
    expect(timer.State).toBe("IDLE");
  });
});

describe("updateTimer", () => {
  it("routes a mode change and its duration through one call", async () => {
    const timer = CampaignTimer.create({
      campaignId: "campaign-1",
      label: "Session",
      mode: "STOPWATCH",
    });
    vi.mocked(repository.findById).mockResolvedValue(timer);

    const { timer: updated } = await service.updateTimer({
      id: timer.Id.toString(),
      mode: "COUNTDOWN",
      durationSeconds: 90,
    });

    expect(updated.Mode).toBe("COUNTDOWN");
    expect(updated.DurationSeconds).toBe(90);
    expect(repository.update).toHaveBeenCalledWith(timer);
  });

  it("changes only the duration when no mode is supplied", async () => {
    const timer = countdown(60);
    vi.mocked(repository.findById).mockResolvedValue(timer);

    const { timer: updated } = await service.updateTimer({
      id: timer.Id.toString(),
      durationSeconds: 120,
    });

    expect(updated.Mode).toBe("COUNTDOWN");
    expect(updated.DurationSeconds).toBe(120);
  });

  it("keeps the duration when only the label changes", async () => {
    const timer = countdown(45);
    vi.mocked(repository.findById).mockResolvedValue(timer);

    const { timer: updated } = await service.updateTimer({
      id: timer.Id.toString(),
      label: "Renamed",
    });

    expect(updated.Label).toBe("Renamed");
    expect(updated.DurationSeconds).toBe(45);
  });
});

describe("running a timer", () => {
  it("start stamps the caller's instant, not the service's own clock", async () => {
    const timer = countdown();
    vi.mocked(repository.findById).mockResolvedValue(timer);

    const { timer: started } = await service.startTimer(
      timer.Id.toString(),
      T0,
    );

    expect(started.StartedAt).toEqual(T0);
    expect(started.State).toBe("RUNNING");
    expect(repository.update).toHaveBeenCalledWith(timer);
  });

  // The resolvers pass a clock rather than an instant, so a write that waited
  // behind another on the row lock is stamped after it, not before.
  it("reads a clock argument inside the repository's modify", async () => {
    const timer = countdown();
    vi.mocked(repository.findById).mockResolvedValue(timer);
    const order: string[] = [];
    vi.mocked(repository.update).mockImplementation(async () => {
      order.push("save");
    });
    const clock = vi.fn(() => {
      order.push("clock");
      return T0;
    });

    const { timer: started } = await service.startTimer(
      timer.Id.toString(),
      clock,
    );

    expect(started.StartedAt).toEqual(T0);
    expect(clock).toHaveBeenCalledOnce();
    expect(order).toEqual(["clock", "save"]);
  });

  it("pause banks the run measured against the instant passed in", async () => {
    const timer = countdown();
    vi.mocked(repository.findById).mockResolvedValue(timer);

    await service.startTimer(timer.Id.toString(), T0);
    const { timer: paused } = await service.pauseTimer(
      timer.Id.toString(),
      at(30),
    );

    expect(paused.State).toBe("PAUSED");
    expect(paused.ElapsedSeconds).toBe(30);
  });

  it("reset clears progress and the round", async () => {
    const timer = CampaignTimer.create({
      campaignId: "campaign-1",
      label: "Turn clock",
      mode: "ROUND",
      durationSeconds: 30,
    });
    vi.mocked(repository.findById).mockResolvedValue(timer);

    await service.advanceRound(timer.Id.toString(), T0, 4);
    const { timer: reset } = await service.resetTimer(timer.Id.toString());

    expect(reset.RoundNumber).toBe(1);
    expect(reset.ElapsedSeconds).toBe(0);
    expect(reset.State).toBe("IDLE");
  });

  it("advanceRound mirrors an explicit round supplied by a combat system", async () => {
    const timer = CampaignTimer.create({
      campaignId: "campaign-1",
      label: "Turn clock",
      mode: "ROUND",
      durationSeconds: 30,
    });
    vi.mocked(repository.findById).mockResolvedValue(timer);

    const { timer: advanced } = await service.advanceRound(
      timer.Id.toString(),
      T0,
      6,
    );

    expect(advanced.RoundNumber).toBe(6);
  });
});

describe("the before-state a change reports", () => {
  // Read inside the lock, on the state the change is applied to: a hide
  // queued behind a concurrent unhide must report that players could see it,
  // or they are never told it went away.
  it("reports the visibility the locked row had before the change", async () => {
    // What the row holds once a concurrent unhide has committed.
    const committed = CampaignTimer.create({
      campaignId: "campaign-1",
      label: "Ritual",
      mode: "COUNTDOWN",
      durationSeconds: 60,
      visibleToPlayers: true,
    });
    vi.mocked(repository.findById).mockResolvedValue(committed);

    const change = await service.updateTimer({
      id: committed.Id.toString(),
      visibleToPlayers: false,
    });

    expect(change.wasVisibleToPlayers).toBe(true);
    expect(change.timer.VisibleToPlayers).toBe(false);
  });

  it("reports a still-hidden timer as having been hidden", async () => {
    const timer = CampaignTimer.create({
      campaignId: "campaign-1",
      label: "Ritual",
      mode: "COUNTDOWN",
      durationSeconds: 60,
      visibleToPlayers: false,
    });
    vi.mocked(repository.findById).mockResolvedValue(timer);

    const change = await service.startTimer(timer.Id.toString(), T0);

    expect(change.wasVisibleToPlayers).toBe(false);
  });

  it("throws NotFound when the timer is gone by the time the lock is taken", async () => {
    vi.mocked(repository.findById).mockResolvedValue(null);

    await expect(service.resetTimer("gone")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe("deleteTimer", () => {
  it("returns the deleted timer so the resolver can publish it", async () => {
    const timer = countdown();
    vi.mocked(repository.findById).mockResolvedValue(timer);

    const deleted = await service.deleteTimer(timer.Id.toString());

    expect(deleted).toBe(timer);
    expect(repository.delete).toHaveBeenCalledWith(timer.Id);
  });
});
