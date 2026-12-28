/**
 * Small per-group lists kept on this phone (localStorage), by id.
 *
 * Browser storage can be missing or throw (private mode, blocked site data),
 * so every access is guarded; the app still works, just without remembering.
 */
import { useSyncExternalStore } from "react";

type Items<T> = Record<string, T>;

export function phoneStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** `name` is part of the storage key, so changing it forgets what's stored. */
export function createPhoneStore<T>(name: string) {
  const key = (groupId: string) => `owezy:${name}:${groupId}`;
  const changed = `owezy:${name}-changed`;
  const EMPTY: Items<T> = {};
  let cache: { raw: string | null; value: Items<T> } = { raw: null, value: EMPTY };

  function load(groupId: string, store: Storage | null = phoneStorage()): Items<T> {
    try {
      const raw = store?.getItem(key(groupId));
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function write(groupId: string, items: Items<T>, store: Storage | null) {
    try {
      if (Object.keys(items).length === 0) store?.removeItem(key(groupId));
      else store?.setItem(key(groupId), JSON.stringify(items));
    } catch {
      // Full or blocked storage: it just won't survive a reload.
    }
    if (typeof window !== "undefined") window.dispatchEvent(new Event(changed));
  }

  /** Keep (or update) an item; returns the new set. */
  function put(groupId: string, id: string, item: T, store: Storage | null = phoneStorage()) {
    const items = { ...load(groupId, store), [id]: item };
    write(groupId, items, store);
    return items;
  }

  /** Forget an item; returns the new set. */
  function remove(groupId: string, id: string, store: Storage | null = phoneStorage()) {
    const items = { ...load(groupId, store) };
    delete items[id];
    write(groupId, items, store);
    return items;
  }

  function snapshot(groupId: string): Items<T> {
    let raw: string | null = null;
    try {
      raw = phoneStorage()?.getItem(key(groupId)) ?? null;
    } catch {
      raw = null;
    }
    // Same text as last time: same object, so React doesn't re-render for nothing.
    if (raw !== cache.raw) cache = { raw, value: raw ? load(groupId) : EMPTY };
    return cache.value;
  }

  function subscribe(onChange: () => void) {
    window.addEventListener(changed, onChange);
    window.addEventListener("storage", onChange); // another tab
    return () => {
      window.removeEventListener(changed, onChange);
      window.removeEventListener("storage", onChange);
    };
  }

  /** A group's items, live. Empty while server rendering (they only exist on the phone). */
  function useItems(groupId: string): Items<T> {
    return useSyncExternalStore(
      subscribe,
      () => snapshot(groupId),
      () => EMPTY,
    );
  }

  return { load, put, remove, useItems };
}
