import { useCallback, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import { getSafeNodeHandle } from "@/utils/tvFocus";

export interface UseNodeHandlesResult<K extends string = string> {
  handles: Partial<Record<K, number>>;
  /** Returns a referentially stable ref callback for the given key across re-renders. */
  refFor: (key: K) => (node: any) => void;
  /** Registers a node handle for key. Ignores null/undefined detach to prevent render loops. */
  register: (key: K, node: any) => void;
  /** Clears all recorded handles while preserving object identity if already empty. */
  reset: () => void;
}

/**
 * Tracks native Android/tvOS node handles keyed by stable string IDs.
 *
 * Guarantees:
 * 1. `refFor(key)` returns the exact same function identity for the same `key` across renders,
 *    preventing React's ref detach(null)/attach(node) churn on re-render.
 * 2. `register(key, null)` or unresolvable handles (`undefined`) never delete or call `setState`,
 *    preventing "Maximum update depth exceeded" even if a caller passes an unstable ref callback.
 * 3. Re-registering the same numeric handle preserves the previous state object reference.
 */
export function useNodeHandles<K extends string = string>(): UseNodeHandlesResult<K> {
  const [handles, setHandles] = useState<Partial<Record<K, number>>>({});
  const handlesRef = useRef<Partial<Record<K, number>>>({});
  const callbackCacheRef = useRef<Map<K, (node: any) => void>>(new Map());

  const register = useCallback((key: K, node: any) => {
    if (node == null) return;
    const nextHandle = getSafeNodeHandle(node);
    if (nextHandle === undefined) return;
    if (handlesRef.current[key] === nextHandle) return;
    const next = { ...handlesRef.current, [key]: nextHandle };
    handlesRef.current = next;
    setHandles(next);
  }, []);

  const refFor = useCallback(
    (key: K) => {
      let cb = callbackCacheRef.current.get(key);
      if (!cb) {
        cb = (node: any) => {
          register(key, node);
        };
        callbackCacheRef.current.set(key, cb);
      }
      return cb;
    },
    [register]
  );

  const reset = useCallback(() => {
    if (Object.keys(handlesRef.current).length === 0) return;
    const empty: Partial<Record<K, number>> = {};
    handlesRef.current = empty;
    setHandles(empty);
  }, []);

  return { handles, refFor, register, reset };
}

export interface UseSingleNodeHandleOptions {
  /** When false, node handle lookup and state updates are skipped (default: true). */
  enabled?: boolean;
  /** Optional imperative ref to keep in sync (updated on both mount and null unmount). */
  externalRef?: MutableRefObject<any>;
}

/**
 * Tracks a single native Android/tvOS node handle with a permanently stable ref callback.
 * Never triggers `setState` on `null` detach or `undefined` handle resolution.
 */
export function useSingleNodeHandle(
  options: UseSingleNodeHandleOptions = {}
): readonly [number | undefined, (node: any) => void] {
  const [handle, setHandle] = useState<number | undefined>(undefined);
  const handleRef = useRef<number | undefined>(undefined);
  const enabledRef = useRef<boolean>(options.enabled ?? true);
  const externalRefHolder = useRef<MutableRefObject<any> | undefined>(options.externalRef);

  enabledRef.current = options.enabled ?? true;
  externalRefHolder.current = options.externalRef;

  const stableRef = useCallback((node: any) => {
    if (externalRefHolder.current) {
      externalRefHolder.current.current = node;
    }
    if (!enabledRef.current || node == null) return;
    const nextHandle = getSafeNodeHandle(node);
    if (nextHandle === undefined) return;
    if (handleRef.current === nextHandle) return;
    handleRef.current = nextHandle;
    setHandle(nextHandle);
  }, []);

  return [handle, stableRef] as const;
}

/**
 * Shallow-compares two flat handle maps whose values are numbers or undefined.
 */
export function areHandlesEqual(
  a: Record<string, number | undefined>,
  b: Record<string, number | undefined>
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (a[k] !== b[k]) return false;
  }
  return true;
}
