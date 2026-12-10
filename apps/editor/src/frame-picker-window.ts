import type { FramePickerCell } from './frame-picker-cache';
import type { FramePickerSettings } from './frame-picker-settings';

/** What the detached Frame Picker shows; the editor window owns it and the screenshots. */
export type FramePickerWindowState = {
  title: string | undefined;
  /** Changes when the symbol or its content changes; the window drops its screenshots then. */
  version: string | undefined;
  message: string;
  cells: FramePickerCell[];
  settings: FramePickerSettings;
  pinned: boolean;
  canPin: boolean;
  canPick: boolean;
  current: number | undefined;
};
export type FramePickerWindowRequest =
  | { type: 'visible'; frames: number[]; size: number }
  | { type: 'pick'; frame: number }
  | { type: 'settings'; settings: FramePickerSettings }
  | { type: 'pin' }
  | { type: 'refresh' };

export const framePickerChannel = (session: string) => 'splash-frame-picker-' + session;

/**
 * Opens the Frame Picker as its own desktop window at `place` (logical screen pixels).
 * `returned` runs when the window closes or asks to go back into the app.
 */
export function openFramePickerWindow(
  place: { x: number; y: number; width: number; height: number },
  state: () => FramePickerWindowState,
  request: (message: FramePickerWindowRequest) => void,
  returned: (where: 'app' | 'closed') => void,
  failed: (error: string) => void,
) {
  const session = crypto.randomUUID();
  const channel = new BroadcastChannel(framePickerChannel(session));
  let closed = false, ready = false, unlisten: (() => void) | undefined;
  const invoke = (action: string, extra: Record<string, number> = {}) =>
    import('@tauri-apps/api/core').then((api) => api.invoke('frame_picker_window', { session, action, ...extra }));
  const timer = window.setTimeout(() => {
    if (!ready && !closed) failed('The Frame Picker window did not open.');
  }, 15000);
  function dispose(where: 'app' | 'closed') {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    unlisten?.();
    window.removeEventListener('pagehide', shutdown);
    channel.postMessage({ type: 'shutdown' });
    channel.close();
    void invoke('close').catch(() => {});
    returned(where);
  }
  const shutdown = () => dispose('closed');
  channel.onmessage = ({ data }) => {
    if (closed || !data || typeof data.type !== 'string') return;
    if (data.type === 'ready') {
      ready = true;
      clearTimeout(timer);
      channel.postMessage({ type: 'state', state: state() });
      return;
    }
    if (data.type === 'dock') return dispose('app');
    if (data.type === 'visible' && Array.isArray(data.frames) && typeof data.size === 'number')
      request({ type: 'visible', frames: data.frames.filter(Number.isInteger), size: data.size });
    else if (data.type === 'pick' && Number.isInteger(data.frame)) request({ type: 'pick', frame: data.frame });
    else if (data.type === 'settings' && data.settings) request({ type: 'settings', settings: data.settings });
    else if (data.type === 'pin' || data.type === 'refresh') request({ type: data.type });
  };
  window.addEventListener('pagehide', shutdown);
  void (async () => {
    const { listen } = await import('@tauri-apps/api/event');
    const off = await listen<string>('frame-picker-closed', (event) => {
      if (event.payload === session) dispose('closed');
    });
    if (closed) return off();
    unlisten = off;
    await invoke('open', {
      x: Math.round(place.x), y: Math.round(place.y),
      width: Math.round(place.width), height: Math.round(place.height),
    });
  })().catch((error) => {
    if (!closed) {
      failed(String(error));
      dispose('app');
    }
  });
  return {
    /** Send the current state (call after any change). */
    update() {
      if (ready && !closed) channel.postMessage({ type: 'state', state: state() });
    },
    thumbnail(version: string, frame: number, size: number, blob: Blob) {
      if (ready && !closed) channel.postMessage({ type: 'thumbnail', version, frame, size, blob });
    },
    focus() { void invoke('focus').catch(() => {}); },
    close() { dispose('closed'); },
    get open() { return !closed; },
  };
}
