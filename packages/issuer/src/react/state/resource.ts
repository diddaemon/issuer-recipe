import { asFailure, type ApiFailure } from "../data/api.ts";

/** Runs something later and returns how to cancel it. Tests pass their own. */
export interface Clock {
  after(ms: number, run: () => void): () => void;
}

export const browserClock: Clock = {
  after(ms, run) {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};

/**
 * What a resource holds now. A ready resource keeps its value while it is read again; a read
 * that then fails leaves the value and records the error in `refreshError`.
 */
export type ResourceSnapshot<T> =
  | { status: "pending" }
  | { status: "ready"; value: T; refreshError: ApiFailure | null }
  | { status: "failed"; error: ApiFailure };

/** Read the value again every `every` milliseconds while `while(value)` holds and someone is subscribed. */
export interface Polling<T> {
  while(value: T): boolean;
  every: number;
  clock: Clock;
}

const PENDING = { status: "pending" } as const;
const ignore = () => {};

/**
 * One remote value and its loading state: pending, ready or failed. It is the only place that
 * state is kept. React reads it with `use` (the first load suspends) and `useSyncExternalStore`
 * (later changes re-render); nothing here knows about React.
 */
export class Resource<T> {
  readonly #load: () => Promise<T>;
  readonly #polling: Polling<T> | null;
  readonly #listeners = new Set<() => void>();
  #snapshot: ResourceSnapshot<T> = PENDING;
  #reading: Promise<T> | null = null;
  /** Counts loads and writes, so an answer that was overtaken changes nothing. */
  #turn = 0;
  #cancelPoll: (() => void) | null = null;

  constructor(load: () => Promise<T>, polling: Polling<T> | null = null) {
    this.#load = load;
    this.#polling = polling;
  }

  getSnapshot = (): ResourceSnapshot<T> => this.#snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    if (!this.#cancelPoll) this.#planPoll();
    return () => {
      this.#listeners.delete(listener);
      if (!this.#listeners.size) this.#stopPoll();
    };
  };

  /**
   * The value as a promise, loading it if nothing has yet. The promise stays the same until the
   * value is replaced, which is what React's `use` needs.
   */
  read(): Promise<T> {
    this.#reading ??= this.#fetch();
    return this.#reading;
  }

  /** Load again, keeping the current value until the answer arrives. Never rejects. */
  refresh = (): Promise<void> => {
    const fetching = this.#fetch();
    if (this.#snapshot.status !== "ready") this.#reading = fetching;
    return fetching.then(ignore, ignore);
  };

  /** Load again after a failed first load. */
  retry = (): void => {
    this.#reading = this.#fetch();
    this.#publish(PENDING);
  };

  /** Take a value the server just gave, such as a mutation's answer. */
  set(value: T): void {
    this.#turn++;
    this.#reading = Promise.resolve(value);
    this.#publish({ status: "ready", value, refreshError: null });
  }

  /** Forget the value; the next read loads it. */
  clear(): void {
    this.#turn++;
    this.#reading = null;
    this.#publish(PENDING);
  }

  #fetch(): Promise<T> {
    const turn = ++this.#turn;
    const overtaken = () => turn !== this.#turn;
    const fetching: Promise<T> = new Promise<T>((resolve) => resolve(this.#load())).then(
      (value) => {
        if (overtaken()) return value;
        this.#reading = fetching;
        this.#publish({ status: "ready", value, refreshError: null });
        return value;
      },
      (thrown) => {
        const error = asFailure(thrown);
        if (!overtaken()) this.#publish(this.#afterFailure(error));
        throw error;
      },
    );
    fetching.catch(ignore);
    return fetching;
  }

  #afterFailure(error: ApiFailure): ResourceSnapshot<T> {
    const before = this.#snapshot;
    if (before.status === "ready") return { ...before, refreshError: error };
    return { status: "failed", error };
  }

  #publish(snapshot: ResourceSnapshot<T>) {
    this.#snapshot = snapshot;
    this.#planPoll();
    for (const listener of [...this.#listeners]) listener();
  }

  #stopPoll() {
    this.#cancelPoll?.();
    this.#cancelPoll = null;
  }

  #planPoll() {
    this.#stopPoll();
    const polling = this.#polling;
    const snapshot = this.#snapshot;
    if (!polling || snapshot.status !== "ready" || !this.#listeners.size) return;
    if (!polling.while(snapshot.value)) return;
    // A failed read waits twice as long before the next.
    const wait = snapshot.refreshError ? polling.every * 2 : polling.every;
    this.#cancelPoll = polling.clock.after(wait, () => {
      this.#cancelPoll = null;
      void this.refresh();
    });
  }
}
