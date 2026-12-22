import { use, useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { asFailure, type ApiFailure } from "../data/api.ts";
import type { Resource, ResourceSnapshot } from "../state/resource.ts";

/**
 * A first load that failed, thrown to the nearest error boundary. It carries its own retry, so the
 * boundary needs to know nothing about what was loading.
 */
export class LoadFailure extends Error {
  readonly failure: ApiFailure;
  readonly retry: () => void;
  constructor(failure: ApiFailure, retry: () => void) {
    super(failure.message);
    this.name = "LoadFailure";
    this.failure = failure;
    this.retry = retry;
  }
}

/** A resource's state as it is, without suspending. */
export function useResourceSnapshot<T>(resource: Resource<T>): ResourceSnapshot<T> {
  return useSyncExternalStore(resource.subscribe, resource.getSnapshot, resource.getSnapshot);
}

/**
 * A resource's value. The first load suspends, so the nearest `<Suspense>` shows the placeholder;
 * a first load that failed throws a {@link LoadFailure} to the nearest error boundary. Later
 * changes re-render with the new value, and a failed re-read keeps the old one.
 */
export function useResource<T>(resource: Resource<T>): T {
  const snapshot = useResourceSnapshot(resource);
  if (snapshot.status === "ready") return snapshot.value;
  if (snapshot.status === "failed") throw new LoadFailure(snapshot.error, resource.retry);
  return use(resource.read());
}

/** Something the person starts: whether it is running, and why it last failed. */
export interface Command<Args extends unknown[]> {
  /** Start it. Ignored while it is already running. */
  run(...args: Args): void;
  pending: boolean;
  error: ApiFailure | null;
}

/**
 * Runs an async command as a React transition, so `pending` is React's own account of it and an
 * optimistic update made inside lasts exactly as long as the command.
 */
export function useCommand<Args extends unknown[]>(command: (...args: Args) => Promise<unknown>): Command<Args> {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<ApiFailure | null>(null);
  const running = useRef(false);
  const run = (...args: Args) => {
    if (running.current) return;
    running.current = true;
    startTransition(async () => {
      setError(null);
      try {
        await command(...args);
      } catch (thrown) {
        setError(asFailure(thrown));
      } finally {
        running.current = false;
      }
    });
  };
  return { run, pending, error };
}

/** True once `active` has held for `afterMs` without a break: the wait has become a slow one. */
export function useSlow(active: boolean, afterMs = 8_000): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setSlow(true), afterMs);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [active, afterMs]);
  return active && slow;
}
