import { Counter, CounterId, CounterStep } from "@campaignos/domain";
import type {
  Counter as PrismaCounter,
  CounterStep as PrismaCounterStep,
} from "@campaignos/database";

// A Counter is never read without its steps — they're value objects of the
// aggregate, not a separately-addressable relation.
export type PrismaCounterWithSteps = PrismaCounter & {
  steps: PrismaCounterStep[];
};

export class CounterMapper {
  static toDomain(record: PrismaCounterWithSteps): Counter {
    return Counter.rehydrate({
      id: CounterId.fromString(record.id),
      campaignId: record.campaignId,
      name: record.name,
      description: record.description,
      // Sorted here rather than trusting the query's orderBy: the aggregate
      // rejects a non-contiguous run, so the order this arrives in is an
      // invariant, not a presentation detail.
      steps: [...record.steps]
        .sort((left, right) => left.index - right.index)
        .map((step) =>
          CounterStep.create({
            index: step.index,
            description: step.description,
          }),
        ),
      filled: record.filled,
      visibleToPlayers: record.visibleToPlayers,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  static toPersistence(counter: Counter) {
    return {
      id: counter.Id.toString(),
      campaignId: counter.CampaignId,
      name: counter.Name,
      description: counter.Description,
      filled: counter.Filled,
      visibleToPlayers: counter.VisibleToPlayers,
      createdAt: counter.CreatedAt,
      updatedAt: counter.UpdatedAt,
    };
  }

  static stepsToPersistence(counter: Counter) {
    return counter.Steps.map((step) => ({
      counterId: counter.Id.toString(),
      index: step.Index,
      description: step.Description,
    }));
  }
}
