import { core } from './core';

/** Where saved games go. The test window replaces it, because a sandboxed page has no storage. @internal */
export const store = {
  read(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  write(key: string, text: string | null): boolean {
    try {
      if (text === null) localStorage.removeItem(key);
      else localStorage.setItem(key, text);
      return true;
    } catch {
      return false;
    }
  },
};
const open = new Map<string, SharedObject>();

/**
 * Data that is still there the next time the movie runs, for saved games and settings.
 * `const save = SharedObject.getLocal('save'); save.data.level = 3;`
 * Changes are saved by themselves; `flush()` saves at once.
 */
export class SharedObject {
  /** Put anything here that can be written as JSON. */
  data: any;
  private saved: string;
  private constructor(private key: string) {
    this.saved = store.read(key) ?? '{}';
    try {
      this.data = JSON.parse(this.saved);
    } catch {
      this.data = {};
    }
  }
  static getLocal(name: string): SharedObject {
    const key = `splash:${core.movie!.name}:${name}`;
    let object = open.get(key);
    if (!object) open.set(key, (object = new SharedObject(key)));
    return object;
  }
  /** Save now. Returns false when the browser doesn't allow it. */
  flush(): boolean {
    const text = JSON.stringify(this.data);
    if (text === this.saved) return true;
    this.saved = text;
    return store.write(this.key, text);
  }
  /** Delete everything saved under this name. */
  clear(): void {
    this.data = {};
    this.saved = '{}';
    store.write(this.key, null);
  }
}
/** The short way: one value under one name. `storage.set('best', 1200); storage.get('best', 0);` */
export const storage = {
  get<T = any>(name: string, fallback?: T): T {
    const { data } = SharedObject.getLocal('values');
    return (name in data ? data[name] : fallback) as T;
  },
  set(name: string, value: unknown): void {
    const object = SharedObject.getLocal('values');
    object.data[name] = value;
    object.flush();
  },
  remove(name: string): void {
    const object = SharedObject.getLocal('values');
    delete object.data[name];
    object.flush();
  },
};
const flushAll = () => open.forEach((object) => object.flush());
let since = 0;
core.hooks.update.push((delta) => {
  if ((since += delta) < 2) return;
  since = 0;
  flushAll();
});
core.hooks.pause.push(flushAll);
core.start.push(() => window.addEventListener('pagehide', flushAll));
core.hooks.reset.push(() => {
  flushAll();
  open.clear();
});
