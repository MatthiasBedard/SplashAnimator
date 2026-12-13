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

/** Initial desktop placement in logical screen pixels, keeping the previews on opposite sides. */
export function toolWindowPlace(tool: 'frame-picker' | 'observer' | 'camera') {
  const picker = tool === 'frame-picker';
  const width = Math.max(240, Math.min(picker ? 420 : 500, window.innerWidth - 32));
  const height = Math.max(200, Math.min(picker ? 520 : 360, window.innerHeight - 96));
  const left = tool === 'observer' ? 16 : Math.max(16, window.innerWidth - width - (picker ? 56 : 16));
  const top = Math.max(40, Math.round((window.innerHeight - height) / 2));
  return { x: window.screenX + left, y: window.screenY + top, width, height };
}

export const framePickerChannel = (session: string) => 'splash-frame-picker-' + session;

/**
 * Opens the Frame Picker as its own window at `place` (logical screen pixels): a desktop
 * window owned by the editor, or on the web a browser popup.
 * `returned` runs when the window closes or asks to go back into the app.
 */
export function openFramePickerWindow(
  place: { x: number; y: number; width: number; height: number },
  state: () => FramePickerWindowState,
  request: (message: FramePickerWindowRequest) => void,
  returned: (where: 'app' | 'closed') => void,
  failed: (error: string) => void,
  kind: 'desktop' | 'popup' = 'desktop',
) {
  const session = crypto.randomUUID();
  const channel = new BroadcastChannel(framePickerChannel(session));
  let closed = false, ready = false, unlisten: (() => void) | undefined, popup: Window | null = null, popupPoll: number | undefined;
  /** Screenshots the window has, so cached ones are sent once and only when it asks. */
  const sent = new Set<string>();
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
    clearInterval(popupPoll);
    window.removeEventListener('pagehide', shutdown);
    channel.postMessage({ type: 'shutdown' });
    channel.close();
    if (kind === 'popup') popup?.close();
    else void invoke('close').catch(() => {});
    returned(where);
  }
  const shutdown = () => dispose('closed');
  channel.onmessage = ({ data }) => {
    if (closed || !data || typeof data.type !== 'string') return;
    if (data.type === 'ready') {
      ready = true;
      clearTimeout(timer);
      sent.clear();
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
  if (kind === 'popup') {
    // Opened from the click itself so the browser allows the popup.
    const url = new URL(window.location.href);
    url.hash = 'frame-picker=' + session;
    popup = window.open('about:blank', '_blank', `popup,width=${Math.round(place.width)},height=${Math.round(place.height)},left=${Math.round(place.x)},top=${Math.round(place.y)},resizable=yes`);
    if (!popup) {
      dispose('app');
      failed('The browser blocked the Frame Picker window. Allow popups for Splash Animator and try again.');
    } else {
      popup.location.replace(url.href);
      popupPoll = window.setInterval(() => { if (popup?.closed) dispose('closed'); }, 300);
    }
  } else void (async () => {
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
    if (closed) await invoke('close');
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
    /** Send a screenshot unless the window already has it. */
    thumbnail(version: string, frame: number, size: number, blob: Blob) {
      const key = version + '|' + size + ':' + frame;
      if (!ready || closed || sent.has(key)) return;
      if (sent.size > 4000) sent.clear();
      sent.add(key);
      channel.postMessage({ type: 'thumbnail', version, frame, size, blob });
    },
    /** A refresh: the window must get the screenshots again. */
    forget() { sent.clear(); },
    focus() {
      if (kind === 'popup') popup?.focus();
      else void invoke('focus').catch(() => {});
    },
    close() { dispose('closed'); },
    get open() { return !closed; },
  };
}
