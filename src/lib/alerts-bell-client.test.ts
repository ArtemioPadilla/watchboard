import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installAlertsBell } from './alerts-bell-client';
import { openAlerts, takePendingAlerts } from './open-alerts';

/** Just enough of a page for the bell: one button, <html> and window events. */
function page(supported = true) {
  const win = new EventTarget() as unknown as Window;
  const root = { dataset: {} as DOMStringMap };
  const attrs = new Map<string, string>();
  const bell = Object.assign(new EventTarget(), {
    dataset: { on: 'Your alerts', off: 'Turn on alerts' },
    hidden: true,
    title: '',
    setAttribute: (k: string, v: string) => void attrs.set(k, v),
    toggleAttribute: (k: string, on: boolean) => void (on ? attrs.set(k, '') : attrs.delete(k)),
  });
  const opener = new EventTarget();
  const links = [{ hidden: true, querySelector: () => opener }];
  const doc = { documentElement: root, querySelectorAll: (s: string) => (s.startsWith('button') ? [bell] : links) } as unknown as Document;
  vi.stubGlobal('window', Object.assign(win, supported ? { PushManager: class {}, Notification: { permission: 'default' } } : {}));
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', supported ? { serviceWorker: {} } : {});
  vi.stubGlobal('Notification', { permission: 'default' });
  vi.stubGlobal('localStorage', { getItem: () => null });
  return { win, doc, bell, attrs, links, opener };
}

describe('the bell of every page', () => {
  let mount: ReturnType<typeof vi.fn<() => Promise<unknown>>>;
  beforeEach(() => { mount = vi.fn(async () => undefined); });
  afterEach(() => vi.unstubAllGlobals());

  it('stays hidden where the browser cannot receive alerts', () => {
    const p = page(false);
    installAlertsBell(p.doc, p.win, mount);
    expect(p.bell.hidden).toBe(true);
    expect(p.links[0].hidden).toBe(true);
  });

  it('shows on an iPhone, where alerts need the Home Screen first', () => {
    const p = page(false);
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) Safari/604.1', maxTouchPoints: 5 });
    installAlertsBell(p.doc, p.win, mount);
    expect(p.bell.hidden).toBe(false);
    expect(p.attrs.get('aria-label')).toBe('Turn on alerts');
  });

  it('shows itself with its name and fetches nothing until somebody comes near', () => {
    const p = page();
    installAlertsBell(p.doc, p.win, mount);
    expect(p.bell.hidden).toBe(false);
    expect(p.attrs.get('aria-label')).toBe('Turn on alerts');
    expect(mount).not.toHaveBeenCalled();
  });

  it('fetches the panel once, and leaves what was asked for waiting for it', () => {
    const p = page();
    installAlertsBell(p.doc, p.win, mount);
    p.bell.dispatchEvent(new Event('focus'));
    p.bell.dispatchEvent(new Event('click'));
    openAlerts('iran');
    expect(mount).toHaveBeenCalledTimes(1);
    expect(takePendingAlerts()).toBe('iran');
    expect(takePendingAlerts()).toBeUndefined();
  });

  it('"Alerts" in the menu and the footer opens the same panel', () => {
    const p = page();
    installAlertsBell(p.doc, p.win, mount);
    expect(p.links[0].hidden).toBe(false);
    p.opener.dispatchEvent(new Event('click'));
    expect(mount).toHaveBeenCalledTimes(1);
    expect(takePendingAlerts()).toBe('');
  });

  it('a panel that could not be fetched is asked for again by the next press', async () => {
    const p = page();
    mount.mockRejectedValueOnce(new Error('offline'));
    installAlertsBell(p.doc, p.win, mount);
    p.bell.dispatchEvent(new Event('click'));
    await new Promise((r) => setTimeout(r));
    p.bell.dispatchEvent(new Event('click'));
    expect(mount).toHaveBeenCalledTimes(2);
  });

  it('opens for a page that asked before the bell was ready', () => {
    const p = page();
    openAlerts('');
    installAlertsBell(p.doc, p.win, mount);
    expect(mount).toHaveBeenCalledTimes(1);
  });
});
