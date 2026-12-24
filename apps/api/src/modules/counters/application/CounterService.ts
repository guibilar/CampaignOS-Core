import {
  Counter,
  CounterId,
  CounterRepository,
  CounterStepProps,
  NotFoundError,
} from "@campaignos/domain";

export interface CreateCounterDto {
  campaignId: string;
  name: string;
  description?: string | null;
  stepCount: number;
  steps?: CounterStepProps[];
  visibleToPlayers?: boolean;
}

export interface UpdateCounterDto {
  id: string;
  name?: string;
  description?: string | null;
  stepCount?: number;
  steps?: CounterStepProps[];
  visibleToPlayers?: boolean;
}

export class CounterService {
  constructor(private readonly repository: CounterRepository) {}

  /**
   * The campaign's counters; with `visibleToPlayersOnly`, only the revealed
   * ones, narrowed in the query so the list cap counts those alone.
   */
  async listCounters(
    campaignId: string,
    options: { visibleToPlayersOnly?: boolean } = {},
  ): Promise<Counter[]> {
    return this.repository.findByCampaign(campaignId, options);
  }

  async getCounter(id: string): Promise<Counter> {
    const counter = await this.repository.findById(CounterId.fromString(id));

    if (!counter) {
      throw new NotFoundError("Counter not found.");
    }

    return counter;
  }

  async createCounter(dto: CreateCounterDto): Promise<Counter> {
    const counter = Counter.create(dto);

    await this.repository.create(counter);

    return counter;
  }

  async updateCounter(dto: UpdateCounterDto): Promise<Counter> {
    return this.modify(dto.id, (counter) => {
      if (dto.name !== undefined) {
        counter.rename(dto.name);
      }

      if (dto.description !== undefined) {
        counter.changeDescription(dto.description);
      }

      if (dto.visibleToPlayers !== undefined) {
        counter.setVisibleToPlayers(dto.visibleToPlayers);
      }

      // Step text can only be rewritten through a resize, since the aggregate
      // owns the "keep what's still in range, clamp progress" rule. A caller
      // editing only the consequences passes the counter's current step count.
      if (dto.stepCount !== undefined || dto.steps !== undefined) {
        counter.resizeSteps(dto.stepCount ?? counter.StepCount, dto.steps);
      }
    });
  }

  async deleteCounter(id: string): Promise<void> {
    const counter = await this.getCounter(id);

    await this.repository.delete(counter.Id);
  }

  async setProgress(id: string, filled: number): Promise<Counter> {
    return this.modify(id, (counter) => counter.setProgress(filled));
  }

  async advanceCounter(id: string): Promise<Counter> {
    return this.modify(id, (counter) => counter.advance());
  }

  async regressCounter(id: string): Promise<Counter> {
    return this.modify(id, (counter) => counter.regress());
  }

  // Every read-modify-write goes through the repository's serialized modify:
  // two concurrent advances must both land.
  private async modify(
    id: string,
    mutate: (counter: Counter) => void,
  ): Promise<Counter> {
    const counter = await this.repository.modify(
      CounterId.fromString(id),
      mutate,
    );

    if (!counter) {
      throw new NotFoundError("Counter not found.");
    }

    return counter;
  }
}
