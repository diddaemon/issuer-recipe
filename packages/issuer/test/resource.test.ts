import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiFailure } from "../src/react/data/api.ts";
import { Resource, type Clock } from "../src/react/state/resource.ts";

/** A load whose answers the test gives one at a time, in the order the loads were started. */
function scripted<T>() {
  const waiting: { resolve(value: T): void; reject(error: unknown): void }[] = [];
  return {
    load: () => new Promise<T>((resolve, reject) => waiting.push({ resolve, reject })),
    get started() {
      return waiting.length;
    },
    answer: (index: number, value: T) => waiting[index]!.resolve(value),
    fail: (index: number, error: unknown) => waiting[index]!.reject(error),
  };
}

/** A clock the test turns by hand: time is the behavior here, so nothing sleeps. */
function manualClock() {
  const timers: { ms: number; run(): void; cancelled: boolean }[] = [];
  const clock: Clock = {
    after(ms, run) {
      const timer = { ms, run, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
  };
  const pending = () => timers.filter((timer) => !timer.cancelled);
  return {
    clock,
    waits: () => pending().map((timer) => timer.ms),
    fire() {
      const next = pending()[0]!;
      next.cancelled = true;
      next.run();
    },
  };
}

const down = new ApiFailure(503, "unavailable", "Down.");
/** Resolves when the resource next tells its subscribers something changed. */
const nextChange = (resource: Resource<number>) =>
  new Promise<void>((resolve) => {
    const unsubscribe = resource.subscribe(() => {
      unsubscribe();
      resolve();
    });
  });

test("a resource is pending until its first load answers, and loads once however often it is read", async () => {
  const source = scripted<string>();
  const resource = new Resource(source.load);
  assert.deepEqual(resource.getSnapshot(), { status: "pending" });
  assert.equal(source.started, 0, "nothing loads until something reads");
  const first = resource.read();
  assert.equal(resource.read(), first, "the same promise, as React's use needs");
  assert.equal(source.started, 1);
  source.answer(0, "a");
  assert.equal(await first, "a");
  assert.deepEqual(resource.getSnapshot(), { status: "ready", value: "a", refreshError: null });
});

test("a failed first load is a failure that retry loads again", async () => {
  const source = scripted<string>();
  const resource = new Resource(source.load);
  const seen: string[] = [];
  resource.subscribe(() => seen.push(resource.getSnapshot().status));
  const first = resource.read();
  source.fail(0, down);
  await assert.rejects(first, down);
  assert.deepEqual(resource.getSnapshot(), { status: "failed", error: down });

  resource.retry();
  assert.deepEqual(resource.getSnapshot(), { status: "pending" });
  source.answer(1, "b");
  assert.equal(await resource.read(), "b");
  assert.deepEqual(seen, ["failed", "pending", "ready"]);
});

test("a refresh keeps the value while it loads, and a failed one keeps it with the error beside it", async () => {
  const source = scripted<string>();
  const resource = new Resource(source.load);
  resource.set("a");
  const refreshed = resource.refresh();
  assert.deepEqual(resource.getSnapshot(), { status: "ready", value: "a", refreshError: null });
  source.fail(0, down);
  await refreshed;
  assert.deepEqual(resource.getSnapshot(), { status: "ready", value: "a", refreshError: down });

  const again = resource.refresh();
  source.answer(1, "b");
  await again;
  assert.deepEqual(resource.getSnapshot(), { status: "ready", value: "b", refreshError: null });
  assert.equal(await resource.read(), "b", "a read after a refresh gives the new value");
});

test("an answer that was overtaken by a newer value changes nothing", async () => {
  const source = scripted<string>();
  const resource = new Resource(source.load);
  const first = resource.read();
  resource.set("newer");
  source.answer(0, "older");
  assert.equal(await first, "older", "the overtaken load itself still ends");
  assert.deepEqual(resource.getSnapshot(), { status: "ready", value: "newer", refreshError: null });

  const slow = resource.refresh();
  resource.clear();
  source.answer(1, "late");
  await slow;
  assert.deepEqual(resource.getSnapshot(), { status: "pending" });
});

test("a resource reads again on its clock only while its value is moving and someone is subscribed", async () => {
  const source = scripted<number>();
  const time = manualClock();
  const resource = new Resource(source.load, { while: (value) => value < 2, every: 2_000, clock: time.clock });
  resource.set(0);
  assert.deepEqual(time.waits(), [], "nobody is subscribed");

  const unsubscribe = resource.subscribe(() => {});
  assert.deepEqual(time.waits(), [2_000]);
  let changed = nextChange(resource);
  time.fire();
  source.fail(0, down);
  await changed;
  assert.deepEqual(time.waits(), [4_000], "a failed read waits twice as long");
  changed = nextChange(resource);
  time.fire();
  source.answer(1, 1);
  await changed;
  assert.deepEqual(time.waits(), [2_000]);
  changed = nextChange(resource);
  time.fire();
  source.answer(2, 2);
  await changed;
  assert.deepEqual(time.waits(), [], "the value stopped moving");

  resource.set(0);
  assert.deepEqual(time.waits(), [2_000]);
  unsubscribe();
  assert.deepEqual(time.waits(), [], "the last subscriber left");
});
