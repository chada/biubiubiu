import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Messages from '../../app/routes/admin/messages';
import Scheduled from '../../app/routes/admin/scheduled';
import Logs from '../../app/routes/admin/logs';

interface Pending { path: string; method: string; resolve: (r: Response) => void; reject: (e: Error) => void }
let host: HTMLDivElement;
let root: Root;
let router: ReturnType<typeof createMemoryRouter>;
let requests: Pending[];
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
function page(kind: string, id: string, cursor: string | null = 'more') {
  return kind === 'messages'
    ? { messages: [{ id, title: id, body: '', group_name: 'default', read: 0, created_at: 1 }], unread: 1, groups: [], nextCursor: cursor }
    : { scheduled: [{ id, status: 'pending', scheduledAt: 1, payload: { input: { title: id }, target: {} } }], nextCursor: cursor };
}
function take(method = 'GET') {
  const i = requests.findIndex(r => r.method === method); expect(i).toBeGreaterThanOrEqual(0);
  return requests.splice(i, 1)[0];
}
async function reply(r: Pending, value: unknown) { await act(async () => r.resolve(json(value))); }
function button(text: string) {
  const b = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === text);
  expect(b, text).toBeDefined(); return b!;
}
async function click(text: string, times = 1) {
  const b = button(text); await act(async () => { for (let i = 0; i < times; i++) b.click(); });
}
async function mount(kind: string, strict = false) {
  router = createMemoryRouter([{ path: '/admin/messages', element: <Messages /> }, { path: '/admin/scheduled', element: <Scheduled /> },
    { path: '/admin/logs', element: <Logs /> }], { initialEntries: [`/admin/${kind}`] });
  await act(async () => root.render(strict ? <StrictMode><RouterProvider router={router} /></StrictMode> : <RouterProvider router={router} />));
}
async function change(kind: string) { await act(async () => router.navigate(`/admin/${kind}?${kind === 'messages' ? 'group=B' : 'status=failed'}`)); }

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('confirm', vi.fn(() => true));
  requests = [];
  vi.stubGlobal('fetch', vi.fn((path: string, init: RequestInit = {}) => path === '/api/devices'
    ? Promise.resolve(json({ devices: [] })) : new Promise<Response>((resolve, reject) => {
      requests.push({ path, method: init.method ?? 'GET', resolve, reject });
    })));
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); router?.dispose(); host.remove();
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe.each(['messages', 'scheduled'])('real admin %s request lifecycles', kind => {
  it('suppresses old query success and error and keeps current errors retryable', async () => {
    await mount(kind); const first = take(); await change(kind); const current = take();
    await reply(first, page(kind, 'OLD QUERY'));
    expect(host.textContent).not.toContain('OLD QUERY');
    await act(async () => current.reject(new Error('current failure')));
    expect(host.textContent).toContain('current failure'); expect(button('Refresh').disabled).toBe(false);
    await click('Refresh'); const old = take();
    await act(async () => router.navigate(`/admin/${kind}`)); const fresh = take();
    await reply(fresh, page(kind, 'NEW QUERY'));
    await act(async () => old.reject(new Error('old failure')));
    expect(host.textContent).toContain('NEW QUERY'); expect(host.textContent).not.toContain('old failure');
  });

  it('deduplicates same-tick load-more clicks and appends a page once', async () => {
    await mount(kind); await reply(take(), page(kind, 'FIRST'));
    await click('Load more', 2);
    expect(requests).toHaveLength(1);
    await reply(take(), page(kind, 'SECOND', null));
    expect(host.textContent).toContain('FIRST'); expect(host.textContent).toContain('SECOND');
  });

  it('does not let an old pagination finally release the new query pagination lock', async () => {
    await mount(kind); await reply(take(), page(kind, 'FIRST'));
    await click('Load more'); const old = take();
    await change(kind); await reply(take(), page(kind, 'CURRENT'));
    expect(button('Load more').disabled).toBe(false);
    await click('Load more'); const current = take();
    await reply(old, page(kind, 'OLD PAGE'));
    expect(button('Loading...').disabled).toBe(true);
    expect(host.textContent).not.toContain('OLD PAGE');
    await reply(current, page(kind, 'CURRENT PAGE', null));
    expect(host.textContent).toContain('CURRENT PAGE');
  });

  it('releases load-more on failure and does not append stale results after refresh', async () => {
    await mount(kind); await reply(take(), page(kind, 'FIRST'));
    await click('Load more'); await act(async () => take().reject(new Error('page failure')));
    expect(button('Load more').disabled).toBe(false); expect(host.textContent).toContain('page failure');
    await click('Load more'); const old = take(); await click('Refresh');
    await reply(take(), page(kind, 'REFRESHED'));
    await reply(old, page(kind, 'STALE PAGE'));
    expect(host.textContent).not.toContain('STALE PAGE'); expect(host.textContent).toContain('REFRESHED');
  });

  it('deduplicates a synchronous repeated business submit and permits retry after failure', async () => {
    await mount(kind); await reply(take(), page(kind, 'FIRST'));
    const label = kind === 'messages' ? 'Mark all read' : 'Cancel';
    await click(label, 2);
    expect(requests).toHaveLength(1);
    await act(async () => take(kind === 'messages' ? 'POST' : 'DELETE').reject(new Error('submit failed')));
    expect(host.textContent).toContain('submit failed');
    await click(label); expect(requests).toHaveLength(1);
  });

  it.each(['success', 'failure'])('ignores an old query submit %s without changing the current query', async outcome => {
    await mount(kind); await reply(take(), page(kind, 'FIRST'));
    await click(kind === 'messages' ? 'Mark all read' : 'Cancel'); const submit = take(kind === 'messages' ? 'POST' : 'DELETE');
    await change(kind); await reply(take(), page(kind, 'CURRENT'));
    if (outcome === 'success') await reply(submit, { success: true });
    else await act(async () => submit.reject(new Error('old submit failed')));
    expect(host.textContent).toContain('CURRENT'); expect(host.textContent).not.toContain('old submit failed');
    expect(requests).toHaveLength(outcome === 'success' ? 1 : 0);
    if (outcome === 'success') {
      const refresh = take();
      expect(refresh.path).toContain(kind === 'messages' ? 'group=B' : 'status=failed');
      await reply(refresh, page(kind, 'CURRENT AFTER WRITE'));
      expect(host.textContent).toContain('CURRENT AFTER WRITE');
      expect(host.textContent).not.toContain('FIRST');
    }
  });

  it('invalidates a refresh started during a submit and reloads authoritatively after success', async () => {
    await mount(kind); await reply(take(), page(kind, 'FIRST'));
    await click(kind === 'messages' ? 'Mark all read' : 'Cancel'); const submit = take(kind === 'messages' ? 'POST' : 'DELETE');
    await click('Refresh'); const stale = take();
    await reply(submit, { success: true });
    const final = take(); await reply(final, page(kind, 'AFTER WRITE'));
    await reply(stale, page(kind, 'BEFORE WRITE'));
    expect(host.textContent).toContain('AFTER WRITE'); expect(host.textContent).not.toContain('BEFORE WRITE');
  });

  it('recovers from StrictMode effect cleanup without leaking the first request or leaving loading stuck', async () => {
    await mount(kind, true); expect(requests).toHaveLength(2);
    const old = take(); const current = take();
    await reply(current, page(kind, 'CURRENT'));
    await reply(old, page(kind, 'ABANDONED'));
    expect(host.textContent).toContain('CURRENT'); expect(host.textContent).not.toContain('ABANDONED');
    expect(button('Refresh').disabled).toBe(false);
  });
});

describe('B3-R2: successful business writes invalidate the current query', () => {
  it.each(['messages', 'scheduled'])('reconciles the current %s query after an earlier-query mutation commits', async kind => {
    await mount(kind); await reply(take(), page(kind, 'FIRST', null));
    const label = kind === 'messages' ? 'Mark all read' : 'Cancel';
    await click(label); const mutation = take(kind === 'messages' ? 'POST' : 'DELETE');
    const search = kind === 'messages' ? '?group=B' : '?status=all';
    await act(async () => router.navigate(`/admin/${kind}${search}`));
    const current = page(kind, kind === 'messages' ? 'B MESSAGE' : 'FIRST', null);
    await reply(take(), current);
    await reply(mutation, { success: true, unread: 0 });
    expect(requests).toHaveLength(1);
    const refresh = take(); expect(refresh.path).toContain(kind === 'messages' ? 'group=B' : '/api/scheduled?');
    if (kind === 'scheduled') expect(refresh.path).not.toContain('status=pending');
    const settled = kind === 'messages'
      ? { ...current, unread: 0, messages: current.messages!.map(m => ({ ...m, read: 1 })) }
      : { ...current, scheduled: current.scheduled!.map(m => ({ ...m, status: 'canceled' })) };
    await reply(refresh, settled);
    if (kind === 'messages') expect(button(label).disabled).toBe(true);
    else expect([...host.querySelectorAll('button')].some(b => b.textContent?.trim() === label)).toBe(false);
    expect(router.state.location.search).toBe(search);
  });

  describe.each(['messages', 'scheduled'])('%s completion ordering', kind => {
    it.each(['first_page', 'more'])('invalidates an in-flight current-query %s read when the old write commits', async phase => {
      await mount(kind); await reply(take(), page(kind, 'FIRST'));
      await click(kind === 'messages' ? 'Mark all read' : 'Cancel');
      const mutation = take(kind === 'messages' ? 'POST' : 'DELETE');
      await change(kind); let stale = take();
      if (phase === 'more') {
        await reply(stale, page(kind, 'CURRENT BEFORE WRITE'));
        await click('Load more'); stale = take();
      }
      await reply(mutation, { success: true });
      expect(requests).toHaveLength(1);
      const refresh = take(); expect(refresh.path).not.toContain('cursor=');
      expect(refresh.path).toContain(kind === 'messages' ? 'group=B' : 'status=failed');
      await reply(refresh, page(kind, 'CURRENT AFTER WRITE'));
      await reply(stale, page(kind, 'STALE BEFORE WRITE'));
      expect(host.textContent).toContain('CURRENT AFTER WRITE');
      expect(host.textContent).not.toContain('STALE BEFORE WRITE');
      expect(button('Load more').disabled).toBe(false);
    });

    it('does not notify a different mounted page after the submitting page unmounts', async () => {
      await mount(kind, true); const old = take(); const current = take();
      await reply(current, page(kind, 'FIRST')); await reply(old, page(kind, 'STALE'));
      await click(kind === 'messages' ? 'Mark all read' : 'Cancel');
      const mutation = take(kind === 'messages' ? 'POST' : 'DELETE');
      await act(async () => router.navigate('/admin/logs'));
      // The newly mounted Logs page also gets StrictMode's two effect setups.
      const reads = requests.splice(0);
      expect(reads).toHaveLength(2);
      for (const read of reads) {
        expect(read.path).toContain('/api/logs?');
        await reply(read, { logs: [], nextCursor: null });
      }
      expect(requests).toHaveLength(0);
      await reply(mutation, { success: true });
      expect(requests).toHaveLength(0);
      expect(router.state.location.pathname).toBe('/admin/logs');
    });
  });

  it('does not report a canceled confirmation as a successful business write and releases the submit lock', async () => {
    await mount('scheduled'); await reply(take(), page('scheduled', 'FIRST'));
    vi.mocked(confirm).mockReturnValueOnce(false);
    await click('Cancel'); expect(requests).toHaveLength(0);
    await click('Cancel'); expect(requests).toHaveLength(1);
    await reply(take('DELETE'), { success: true });
    expect(requests).toHaveLength(1);
    await reply(take(), { scheduled: [], nextCursor: null });
    expect([...host.querySelectorAll('button')].some(b => b.textContent?.trim() === 'Cancel')).toBe(false);
  });
});

it('preserves the actual messages search debounce and grouped/occurrences query contract', async () => {
  vi.useFakeTimers(); await mount('messages'); await reply(take(), page('messages', 'FIRST'));
  const input = host.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'search term');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTimeAsync(299)); expect(requests).toHaveLength(0);
  await act(async () => vi.advanceTimersByTimeAsync(1)); expect(take().path).toContain('q=search+term');
  await act(async () => router.navigate('/admin/messages?grouped=true')); expect(take().path).toContain('grouped=true');
  await act(async () => router.navigate('/admin/messages?grouped=true&occurrencesOf=event'));
  const occurrences = take().path; expect(occurrences).toContain('occurrencesOf=event'); expect(occurrences).not.toContain('grouped=true');
});

it('preserves the independent logs cursor stack and resets it on filter changes', async () => {
  const logs = (title: string, cursor: string | null) => ({ logs: [{ id: title, title, device_name: 'D', status: 'sent', created_at: 1, message_id: null }], nextCursor: cursor });
  await mount('logs'); await reply(take(), logs('PAGE ONE', 'cursor-2'));
  await click('Next'); const next = take(); expect(next.path).toContain('cursor=cursor-2');
  await reply(next, logs('PAGE TWO', null));
  await click('Previous'); const previous = take(); expect(previous.path).not.toContain('cursor=');
  await reply(previous, logs('PAGE ONE', 'cursor-2'));
  await act(async () => router.navigate('/admin/logs?status=failed'));
  const filtered = take(); expect(filtered.path).toContain('status=failed'); expect(filtered.path).not.toContain('cursor=');
  await reply(filtered, logs('FILTERED', null)); expect(host.textContent).toContain('FILTERED');
});
