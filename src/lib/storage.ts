import { clear, createStore, get, promisifyRequest, set, type UseStore } from "idb-keyval";

/** Bump when stored shapes change incompatibly; older data is ignored. */
const VERSION = 2;

let store: UseStore | null | undefined;

function getStore(): UseStore | null {
  if (store === undefined) {
    try {
      store = typeof indexedDB === "undefined" ? null : createStore("letterboxd-to-trakt", "state");
    } catch {
      store = null;
    }
  }
  return store;
}

interface Envelope<T> {
  v: number;
  data: T;
}

function unpack<T>(value: Envelope<T> | undefined): T | undefined {
  return value?.v === VERSION ? value.data : undefined;
}

/** Read a value saved in this browser. Returns undefined if missing, stale or unavailable. */
export async function load<T>(key: string): Promise<T | undefined> {
  const s = getStore();
  if (!s) return undefined;
  try {
    const value = await get<Envelope<T>>(key, s);
    return unpack(value);
  } catch {
    return undefined;
  }
}

/** Read both values from the same IndexedDB snapshot. */
export async function loadTogether<A, B>(
  first: string,
  second: string,
): Promise<[A | undefined, B | undefined]> {
  const s = getStore();
  if (!s) return [undefined, undefined];
  try {
    return await s("readonly", (store) =>
      Promise.all([
        promisifyRequest<Envelope<A> | undefined>(store.get(first)).then(unpack),
        promisifyRequest<Envelope<B> | undefined>(store.get(second)).then(unpack),
      ]),
    );
  } catch {
    return [undefined, undefined];
  }
}

export async function save<T>(key: string, data: T): Promise<void> {
  const s = getStore();
  if (!s) return;
  try {
    await set(key, { v: VERSION, data } satisfies Envelope<T>, s);
  } catch {
    // Private mode or storage full: the app still works, it just won't resume after reload.
  }
}

/** Read and update related values in a single IndexedDB transaction. */
export async function updateTogether<A, B>(
  first: string,
  second: string,
  update: (a: A | undefined, b: B | undefined) => [A | undefined, B | undefined],
  readFirst: (b: B | undefined) => boolean = () => true,
): Promise<void> {
  const s = getStore();
  if (!s) return;
  try {
    await s("readwrite", (store) => {
      const secondRead = store.get(second);
      const write = (a: A | undefined, b: B | undefined) => {
        try {
          const [nextA, nextB] = update(a, b);
          if (nextA !== undefined) store.put({ v: VERSION, data: nextA }, first);
          if (nextB !== undefined) store.put({ v: VERSION, data: nextB }, second);
        } catch {
          store.transaction.abort();
        }
      };
      secondRead.onsuccess = () => {
        const b = unpack<B>(secondRead.result);
        if (!readFirst(b)) {
          write(undefined, b);
          return;
        }
        const firstRead = store.get(first);
        firstRead.onsuccess = () => write(unpack<A>(firstRead.result), b);
      };
      return promisifyRequest(store.transaction);
    });
  } catch {}
}

export async function removeAll(): Promise<void> {
  const s = getStore();
  if (!s) return;
  try {
    await clear(s);
  } catch {}
}
