// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDb } from '../helpers/d1';
import { flush, mutations, renderApp } from './setup';

const sidebar = () => within(screen.getByRole('navigation', { name: 'Groups' }));

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('public page', () => {
  it.each(['/', '/admin'])('shows the deployed commit on %s', async (path) => {
    vi.stubEnv('VITE_COMMIT', 'abc1234');
    await renderApp({ path });
    expect(sidebar().getByText('abc1234')).toBeTruthy();
  });

  it('shows no version when there is none, as in development', async () => {
    await renderApp({ path: '/' });
    expect(sidebar().queryByText(/^Version/)).toBeNull();
  });

  it('shows public repos and groups, read-only', async () => {
    const db = createDb({ seed: true });
    db.exec(`INSERT INTO sync_runs (started_at, finished_at, trigger, ok, repo_count, accounts, gone_count)
             VALUES ('2026-12-01', '2026-12-01T00:00:00Z', 'cron', 1, 32, '["demo-user"]', 0)`);
    const { fetchMock } = await renderApp({ path: '/', db });
    expect(fetchMock).toHaveBeenCalledWith('/api/public/state', expect.anything());
    expect(screen.getByText('15 public repos by demo-user and oss-collective, organized into 3 groups.')).toBeTruthy();
    await waitFor(() => expect(document.title).toBe('demo-user’s repos'));
    expect(sidebar().getByText('Other')).toBeTruthy();
    expect(sidebar().queryByText('Work')).toBeNull();
    expect(sidebar().getByText('github.com/demo-user')).toBeTruthy();
    expect(sidebar().getByText(/^Updated /)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'New top-level group' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /^Select / })).toBeNull();
    expect(screen.queryByRole('button', { name: /Undo/ })).toBeNull();
  });

  it('shows a group without editing controls', async () => {
    await renderApp({ path: '/', hash: '#/g/personal' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Personal');
    expect(screen.getByText('0 repos, 3 including subgroups')).toBeTruthy();
    expect(screen.getByText('No repos directly in this group.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete group' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New subgroup' })).toBeNull();
    expect(screen.queryByLabelText('Hide from public page')).toBeNull();
  });

  it('shows a group’s description, or a folder when it has no icon', async () => {
    await renderApp({ path: '/', hash: '#/g/open-source' });
    expect(screen.getByText('Projects I maintain or contribute to')).toBeTruthy();
    location.hash = '#/g/personal/websites';
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Websites'));
    expect(screen.getByRole('heading', { level: 1 }).querySelector('svg.folder')).toBeTruthy();
    expect(screen.getByText('3 repos', { selector: '.title-actions span' })).toBeTruthy();
  });

  it('lists repos outside any group as Other', async () => {
    await renderApp({ path: '/', hash: '#/ungrouped' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Other');
    expect(screen.getByText('Repos that aren’t in a group.')).toBeTruthy();
    await waitFor(() => expect(document.title).toMatch(/^Other · /));
  });

  it('ignores clicks and editing shortcuts on repos', async () => {
    const { fetchMock } = await renderApp({ path: '/' });
    const row = within(screen.getByRole('list', { name: 'Repositories' })).getAllByRole('listitem')[0];
    fireEvent.click(row);
    fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    await flush();
    expect(mutations(fetchMock)).toEqual([]);
    expect(screen.queryByText(/selected$/)).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Filter repos' }));
  });

  it('says so when there are no groups', async () => {
    const db = createDb();
    await renderApp({ path: '/', db });
    expect(screen.getByText('No groups yet.')).toBeTruthy();
    expect(screen.getByText('0 public repos, organized into 0 groups.')).toBeTruthy();
    await waitFor(() => expect(document.title).toBe('Repos'));
  });
});
