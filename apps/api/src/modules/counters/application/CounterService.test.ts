import { beforeEach, describe, expect, it, vi } from "vitest";
import { Counter, CounterRepository, NotFoundError } from "@campaignos/domain";
import { CounterService } from "./CounterService";

function makeRepository(): CounterRepository {
  const repo: CounterRepository = {
    findById: vi.fn(),
    findByCampaign: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    // Same observable contract as the Prisma implementation, minus the lock:
    // load, mutate, save only if mutate did not throw.
    modify: vi.fn(async (id, mutate) => {
      const counter = await repo.findById(id);
      if (!counter) {
        return null;
      }
      mutate(counter);
      await repo.update(counter);
      return counter;
    }),
    delete: vi.fn(),
  };
  return repo;
}

function makeCounter(): Counter {
  return Counter.create({
    campaignId: "campaign-1",
    name: "Doom of Harrow",
    stepCount: 6,
    steps: [{ index: 2, description: "Strange dreams begin" }],
  });
}

let repository: CounterRepository;
let service: CounterService;

beforeEach(() => {
  repository = makeRepository();
  service = new CounterService(repository);
});

describe("CounterService.listCounters", () => {
  it("returns the campaign's counters", async () => {
    const counters = [makeCounter()];
    vi.mocked(repository.findByCampaign).mockResolvedValue(counters);

    await expect(service.listCounters("campaign-1")).resolves.toBe(counters);
    expect(repository.findByCampaign).toHaveBeenCalledWith("campaign-1", {});
  });

  it("passes a revealed-only read through to the query", async () => {
    vi.mocked(repository.findByCampaign).mockResolvedValue([]);

    await service.listCounters("campaign-1", { visibleToPlayersOnly: true });

    expect(repository.findByCampaign).toHaveBeenCalledWith("campaign-1", {
      visibleToPlayersOnly: true,
    });
  });
});

describe("CounterService.getCounter", () => {
  it("throws NotFoundError for an unknown id", async () => {
    vi.mocked(repository.findById).mockResolvedValue(null);

    await expect(service.getCounter(crypto.randomUUID())).rejects.toThrow(
      NotFoundError,
    );
  });
});

describe("CounterService.createCounter", () => {
  it("persists a new counter with its step consequences", async () => {
    const counter = await service.createCounter({
      campaignId: "campaign-1",
      name: "Doom of Harrow",
      stepCount: 6,
      steps: [{ index: 5, description: "The gate cracks open" }],
    });

    expect(counter.StepCount).toBe(6);
    expect(counter.Filled).toBe(0);
    expect(counter.Steps[4].Description).toBe("The gate cracks open");
    expect(repository.create).toHaveBeenCalledWith(counter);
  });
});

describe("CounterService.updateCounter", () => {
  it("applies only the fields it was given", async () => {
    const counter = makeCounter();
    vi.mocked(repository.findById).mockResolvedValue(counter);

    const updated = await service.updateCounter({
      id: counter.Id.toString(),
      name: "The Long Night",
    });

    expect(updated.Name).toBe("The Long Night");
    expect(updated.StepCount).toBe(6);
    expect(repository.update).toHaveBeenCalledWith(counter);
  });

  it("resizes while keeping surviving consequences and clamping progress", async () => {
    const counter = makeCounter();
    counter.setProgress(6);
    vi.mocked(repository.findById).mockResolvedValue(counter);

    const updated = await service.updateCounter({
      id: counter.Id.toString(),
      stepCount: 4,
    });

    expect(updated.StepCount).toBe(4);
    expect(updated.Filled).toBe(4);
    expect(updated.Steps[1].Description).toBe("Strange dreams begin");
  });

  it("rewrites step consequences without changing the step count", async () => {
    const counter = makeCounter();
    vi.mocked(repository.findById).mockResolvedValue(counter);

    const updated = await service.updateCounter({
      id: counter.Id.toString(),
      steps: [{ index: 6, description: "Harrow falls" }],
    });

    expect(updated.StepCount).toBe(6);
    expect(updated.Steps[5].Description).toBe("Harrow falls");
    expect(updated.Steps[1].Description).toBe("Strange dreams begin");
  });
});

describe("CounterService progress", () => {
  it("advances and persists", async () => {
    const counter = makeCounter();
    vi.mocked(repository.findById).mockResolvedValue(counter);

    const updated = await service.advanceCounter(counter.Id.toString());

    expect(updated.Filled).toBe(1);
    expect(repository.update).toHaveBeenCalledWith(counter);
  });

  it("regresses and persists", async () => {
    const counter = makeCounter();
    counter.setProgress(3);
    vi.mocked(repository.findById).mockResolvedValue(counter);

    const updated = await service.regressCounter(counter.Id.toString());

    expect(updated.Filled).toBe(2);
  });

  it("sets an explicit progress value", async () => {
    const counter = makeCounter();
    vi.mocked(repository.findById).mockResolvedValue(counter);

    const updated = await service.setProgress(counter.Id.toString(), 5);

    expect(updated.Filled).toBe(5);
    expect(updated.CurrentStepDescription).toBeNull();
  });

  it("rejects a progress value beyond the step count", async () => {
    const counter = makeCounter();
    vi.mocked(repository.findById).mockResolvedValue(counter);

    await expect(
      service.setProgress(counter.Id.toString(), 99),
    ).rejects.toThrow();
    expect(repository.update).not.toHaveBeenCalled();
  });
});

describe("CounterService.deleteCounter", () => {
  it("deletes an existing counter", async () => {
    const counter = makeCounter();
    vi.mocked(repository.findById).mockResolvedValue(counter);

    await service.deleteCounter(counter.Id.toString());

    expect(repository.delete).toHaveBeenCalledWith(counter.Id);
  });

  it("throws NotFoundError rather than deleting blind", async () => {
    vi.mocked(repository.findById).mockResolvedValue(null);

    await expect(service.deleteCounter(crypto.randomUUID())).rejects.toThrow(
      NotFoundError,
    );
    expect(repository.delete).not.toHaveBeenCalled();
  });
});
