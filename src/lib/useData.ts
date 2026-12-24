import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

// Minimal "refetch after any change" mechanism: every mutation calls changed(),
// every screen re-runs its loaders. Data is small, so this is simpler than a cache.

let version = 0;
const listeners = new Set<() => void>();

export function changed(): void {
  version++;
  listeners.forEach((l) => l());
}

/** Runs fn after every change (used to schedule a Google sync). */
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export function onChanged(fn: () => void): () => void {
  return subscribe(fn);
}

export function useData<T>(load: () => Promise<T>, deps: unknown[]): T | undefined {
  const v = useSyncExternalStore(subscribe, () => version);
  const [data, setData] = useState<T>();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);
  useEffect(() => {
    let alive = true;
    run().then(
      (d) => alive && setData(d),
      (e) => console.error(e),
    );
    return () => {
      alive = false;
    };
  }, [run, v]);
  return data;
}

/** Runs a mutation, then tells every screen to reload. */
export async function mutate<T>(fn: () => Promise<T>): Promise<T> {
  const r = await fn();
  changed();
  return r;
}
