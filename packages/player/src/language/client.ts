import type { ScriptInfo } from './info';
import type { LanguageReply, LanguageRequest } from './service';

type Reply<K> = Extract<LanguageReply, { kind: K }>;
/** Talks to the language worker. One worker serves every open script. */
class LanguageClient {
  private worker: Worker | undefined;
  private serial = 0;
  private pending = new Map<number, { resolve: (reply: never) => void; reject: (reason: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private info: ScriptInfo | undefined;
  private told = '';

  private users = 0;
  private idle: ReturnType<typeof setTimeout> | undefined;

  /** Keep the worker for an open editor. Call the result when it closes: the last one ends the worker. */
  use(): () => void {
    this.users++;
    clearTimeout(this.idle);
    return () => {
      if (!--this.users) this.idle = setTimeout(() => this.stop(), 1500);
    };
  }
  /** Tell about the project. Only sent on when something changed. */
  project(info: ScriptInfo): void {
    const text = JSON.stringify(info);
    if (text === this.told) return;
    this.told = text;
    this.info = info;
    if (this.worker) void this.send({ kind: 'project', info }).catch(() => {});
  }
  request<R extends LanguageRequest>(request: R): Promise<Reply<R['kind']>> {
    if (!this.worker) {
      this.worker = new Worker(new URL('./language-worker.ts', import.meta.url), { type: 'module', name: 'splash-script-language' });
      this.worker.onmessage = ({ data }) => {
        const job = this.pending.get(data.id);
        if (!job) return;
        this.pending.delete(data.id);
        clearTimeout(job.timer);
        if (data.error !== undefined) job.reject(Error(data.error));
        else job.resolve(data.reply as never);
      };
      this.worker.onerror = (event) => {
        event.preventDefault();
        this.stop('Script help could not start.');
      };
      if (this.info) void this.send({ kind: 'project', info: this.info }).catch(() => {});
    }
    return this.send(request);
  }
  private send<R extends LanguageRequest>(request: R): Promise<Reply<R['kind']>> {
    return new Promise((resolve, reject) => {
      const id = ++this.serial;
      // The first answer waits for the compiler to load.
      const timer = setTimeout(() => this.stop('Script help took too long and was started again.'), 30_000);
      this.pending.set(id, { resolve: resolve as never, reject, timer });
      this.worker!.postMessage({ id, request });
    });
  }
  stop(reason = 'Script help was stopped.'): void {
    this.worker?.terminate();
    this.worker = undefined;
    for (const job of this.pending.values()) {
      clearTimeout(job.timer);
      job.reject(Error(reason));
    }
    this.pending.clear();
  }
}
export const language = new LanguageClient();
