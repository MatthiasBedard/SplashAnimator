import { afterEach, expect, it, vi } from 'vitest';

async function desktopAudio(invoke: (command: string, payload: unknown) => unknown) {
  vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke } });
  const { audioDirectory } = await import('../apps/editor/src/storage');
  return audioDirectory;
}

function deferredRead() {
  let resolve!: (bytes: ArrayBuffer) => void;
  const promise = new Promise<ArrayBuffer>(finish => { resolve = finish; });
  return { promise, resolve };
}

afterEach(() => vi.unstubAllGlobals());

it('serializes reads and writes across projects and keeps the original upload bytes', async () => {
  const read = deferredRead();
  const invoke = vi.fn<(command: string, payload: unknown) => unknown>(command =>
    command === 'project_audio_read' ? read.promise : undefined);
  const audioDirectory = await desktopAudio(invoke);
  const first = audioDirectory('first.spl').readAudio('audio/first.wav');
  const bytes = new Uint8Array(12).fill(7);
  const write = audioDirectory('second.spl').writeNewAudio('audio/second.wav', bytes);
  bytes.fill(9);
  const last = audioDirectory('second.spl').readAudio('audio/last.wav');

  await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
  read.resolve(new Uint8Array(12).fill(3).buffer);
  await expect(first).resolves.toEqual(new Uint8Array(12).fill(3));
  await write;
  await last;
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    'project_audio_read', 'project_audio_write', 'project_audio_read',
  ]);
  const upload = invoke.mock.calls[1][1] as ArrayBuffer;
  const bodyOffset = 4 + new DataView(upload).getUint32(0, true);
  const owner = JSON.parse(new TextDecoder().decode(new Uint8Array(upload, 4, bodyOffset - 4)));
  expect(owner).toEqual({ project: 'second.spl', path: 'audio/second.wav' });
  expect(new Uint8Array(upload, bodyOffset)).toEqual(new Uint8Array(12).fill(7));
  expect(invoke.mock.calls[2][1]).toEqual({ owner: { project: 'second.spl', path: 'audio/last.wav' } });
});

it('removes a cancelled waiter and holds the active slot until the command settles', async () => {
  const read = deferredRead();
  const invoke = vi.fn().mockReturnValueOnce(read.promise).mockResolvedValue(new ArrayBuffer(12));
  const audioDirectory = await desktopAudio(invoke);
  const store = audioDirectory('project.spl');
  const active = new AbortController(), waiter = new AbortController();
  const first = store.readAudio('audio/first.wav', active.signal);
  const cancelled = store.writeNewAudio('audio/cancelled.wav', new Uint8Array(12), waiter.signal);
  const last = store.readAudio('audio/last.wav');

  await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
  waiter.abort();
  await expect(cancelled).rejects.toBe(waiter.signal.reason);
  active.abort();
  expect(invoke).toHaveBeenCalledTimes(1);
  read.resolve(new ArrayBuffer(12));
  await expect(first).rejects.toBe(active.signal.reason);
  await expect(last).resolves.toEqual(new Uint8Array(12));
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenLastCalledWith('project_audio_read', { owner: { project: 'project.spl', path: 'audio/last.wav' } }, undefined);
});

it('advances after a failed native command and still validates response size', async () => {
  const error = new Error('Audio source disappeared.');
  const invoke = vi.fn().mockRejectedValueOnce(error)
    .mockResolvedValueOnce(new ArrayBuffer(11)).mockResolvedValueOnce(new ArrayBuffer(12));
  const audioDirectory = await desktopAudio(invoke);
  const store = audioDirectory('project.spl');
  const rejected = store.readAudio('audio/missing.wav');
  const malformed = store.readAudio('audio/truncated.wav');
  const valid = store.readAudio('audio/valid.wav');
  await expect(rejected).rejects.toBe(error);
  await expect(malformed).rejects.toThrow('Audio asset response is missing or exceeds byte limits.');
  await expect(valid).resolves.toEqual(new Uint8Array(12));
});
