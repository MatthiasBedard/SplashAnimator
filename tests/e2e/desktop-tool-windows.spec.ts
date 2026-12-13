import { expect, test } from './editor-test';

test('desktop previews and Frame Picker open separately, dock and reopen separately', async ({
  page,
}) => {
  test.setTimeout(150000);
  // Exercise the desktop editor and real child routes, substituting a browser
  // popup only for the native window manager.
  await page.addInitScript(() => {
    if (location.hash || window !== window.top) return;
    const children = new Map<string, Window>();
    let callbackId = 0;
    Object.assign(window, {
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' } },
        transformCallback: () => ++callbackId,
        unregisterCallback() {},
        async invoke(
          command: string,
          args: {
            action: string;
            session: string;
            preview?: string;
            width: number;
            height: number;
          },
        ) {
          if (command === 'web_server_status')
            return { running: false, port: 0, urls: [], qrSvg: null, clients: 0 };
          if (command !== 'frame_picker_window') return null;
          if (args.action === 'open') {
            const route = args.preview ?? 'frame-picker';
            const popup = window.open(
              '/#' + route + '=' + args.session,
              '_blank',
              'popup,width=' + args.width + ',height=' + args.height,
            );
            if (!popup) throw Error('Window blocked');
            children.set(args.session, popup);
          } else if (args.action === 'close') {
            children.get(args.session)?.close();
            children.delete(args.session);
          }
        },
      },
    });
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('#startup-screen')).toHaveCount(0, { timeout: 100000 });
  const menu = page.locator('[data-workspace-menu]');
  for (const name of ['Frame Picker', 'Camera Preview', '3D Preview']) {
    const panel = page.getByRole('dialog', { name, exact: true });
    const toggle = async () => {
      await menu.click();
      await page.getByRole('button', { name, exact: true }).click();
    };
    const open = async () => {
      await menu.click();
      expect(errors).toEqual([]);
      const button = page.getByRole('button', { name, exact: true });
      await expect(button).toHaveAttribute('aria-pressed', 'false');
      const [child] = await Promise.all([
        page.waitForEvent('popup', { timeout: 10000 }),
        button.click(),
      ]);
      await expect(child).toHaveTitle(name + ' · Splash Animator');
      const dock = child.getByRole('button', { name: 'Dock', exact: true });
      await expect(dock).toBeVisible({ timeout: 15000 });
      await expect(panel).toHaveCount(0);
      return { child, dock };
    };
    const first = await open();
    await first.dock.click();
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: 'Close ' + name }).click();
    await expect(panel).toHaveCount(0);
    const second = await open();
    await Promise.all([second.child.waitForEvent('close'), toggle()]);
    await expect(panel).toHaveCount(0);
  }
});
