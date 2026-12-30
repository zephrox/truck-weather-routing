import { api } from "../api";
import type { Corridor, Plan, TripRequest } from "../types";

/** A trip being planned, or already planned, with its heatmap following behind. */
export interface Answer {
  plan: Promise<Plan>;
  corridor: Promise<Corridor>;
}

const FRESH_MS = 5 * 60_000;

function ask(trip: TripRequest, signal: AbortSignal): Answer {
  const plan = api.plan(trip, signal);
  const corridor = plan.then(({ id }) => api.corridor(id, signal));
  // Each failure is shown by whoever waits for it. Nobody may be waiting yet.
  corridor.catch(() => {});
  return { plan, corridor };
}

interface Prepared {
  key: string;
  at: number;
  answer: Answer;
  controller: AbortController;
}

/** Plans a trip as soon as the form is complete, so the answer is often ready when asked for. */
export class Preparer {
  private prepared: Prepared | null = null;

  constructor(private readonly start = ask) {}

  prepare(trip: TripRequest): void {
    const key = JSON.stringify(trip);
    if (this.ready(key)) return;
    this.cancel();
    const controller = new AbortController();
    const answer = this.start(trip, controller.signal);
    const prepared = { key, at: Date.now(), answer, controller };
    this.prepared = prepared;
    // A failed guess is dropped quietly, so pressing Compare makes a real attempt.
    answer.plan.catch(() => {
      if (this.prepared === prepared) this.prepared = null;
    });
  }

  /** The prepared answer when it is for this exact trip, or a new request. */
  take(trip: TripRequest, signal: AbortSignal): Answer {
    const ready = this.ready(JSON.stringify(trip));
    if (!ready) {
      this.cancel();
      return this.start(trip, signal);
    }
    signal.addEventListener("abort", () => ready.controller.abort(), { once: true });
    this.prepared = null;
    return ready.answer;
  }

  cancel(): void {
    this.prepared?.controller.abort();
    this.prepared = null;
  }

  private ready(key: string): Prepared | null {
    const { prepared } = this;
    return prepared?.key === key && Date.now() - prepared.at < FRESH_MS ? prepared : null;
  }
}
