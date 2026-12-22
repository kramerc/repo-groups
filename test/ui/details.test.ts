// @vitest-environment happy-dom
// The smaller paths through the UI: drags that aren't allowed, keys that do
// nothing, edits that don't change anything, and the like.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';
import { createDb } from '../helpers/d1';
import { dataTransfer, drag, flush, go, mutations, renderApp } from './setup';

const sidebar = () => within(screen.getByRole('navigation', { name: 'Groups' }));
const node = (name: string) => sidebar().getByText(name).closest('a')!;
const repoRow = (fullName: string) => screen.getByRole('checkbox', { name: `Select ${fullName}` }).closest('li')!;
const toast = () => screen.findByRole('status');
const sectionHead = () => document.querySelector('.section-head')!;

describe('starting up', () => {
  it('ignores a corrupt list of collapsed groups', async () => {
    localStorage.setItem('repo-groups:collapsed', '{not json');
    await renderApp();
    expect(sidebar().getByText('Homelab')).toBeTruthy();
  });

  it.each(['{not json', 'null', '{"sort":"size","includeSubgroups":"yes","hideArchived":1}'])(
    'uses the default list options when the saved ones are %s',
    async (saved) => {
      localStorage.setItem('repo-groups:list-options', saved);
      await renderApp({ hash: '#/g/work' });
      expect((screen.getByRole('combobox', { name: 'Sort' }) as HTMLElement & { value: string }).value).toBe('updated');
      expect(screen.getByLabelText<HTMLInputElement>('Include subgroups').checked).toBe(false);
      expect(screen.getByLabelText<HTMLInputElement>('Hide archived').checked).toBe(false);
    },
  );

  it('suggests making a group when there are none', async () => {
    await renderApp({ db: createDb() });
    expect(screen.getByText('No groups yet. Press + to make one.')).toBeTruthy();
  });
});

describe('toasts', () => {
  it('disappear on their own', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    try {
      await renderApp({ hash: '#/g/personal' });
      fireEvent.click(screen.getByLabelText('Hide from public page'));
      await toast();
      act(() => void vi.advanceTimersByTime(6000));
      expect(screen.queryByRole('status')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('say nothing when a change changes nothing', async () => {
    const { fetchMock } = await renderApp();
    // markdown-lint is already in Open source.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select oss-collective/markdown-lint' }));
    fireEvent.keyDown(document.body, { key: 'm' });
    fireEvent.click(screen.getByRole('option', { name: /^Open source/ }));
    await waitFor(() => expect(mutations(fetchMock)).toEqual(['POST /api/admin/memberships']));
    await flush();
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('changes the server refuses or trims', () => {
  it('stays on a group’s page when deleting it fails', async () => {
    const { db, fetchMock } = await renderApp({ hash: '#/g/personal/homelab' });
    const real = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) =>
      init?.method === 'DELETE' ? Response.json({ error: 'Busy.' }, { status: 500 }) : real(input, init),
    );
    vi.stubGlobal('confirm', () => true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete group' }));
    expect((await toast()).textContent).toContain('Busy.');
    await flush();
    expect(location.hash).toBe('#/g/personal/homelab');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Homelab');
    expect(db.query('SELECT id FROM groups WHERE id = 7')).toHaveLength(1);
  });

  it.each(['#/g/open-source', '#/all'])('stays on %s if the user moves there while a delete is pending', async (hash) => {
    const { db, fetchMock } = await renderApp({ hash: '#/g/personal/homelab' });
    const real = fetchMock.getMockImplementation()!;
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    fetchMock.mockImplementation(async (input, init) => {
      if (init?.method === 'DELETE') await held;
      return real(input, init);
    });
    vi.stubGlobal('confirm', () => true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete group' }));
    await go(hash);
    release();
    expect((await toast()).textContent).toContain('Deleted “Homelab”');
    await flush();
    expect(location.hash).toBe(hash);
    expect(db.query('SELECT id FROM groups WHERE id = 7')).toHaveLength(0);
  });

  it('counts only the repos that were actually added', async () => {
    await renderApp();
    // markdown-lint is already in Open source; dotfiles isn't.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select oss-collective/markdown-lint' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select demo-user/dotfiles' }));
    fireEvent.keyDown(document.body, { key: 'a' });
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /^Open source/ }));
    expect((await toast()).textContent).toContain('Added 1 repo to “Open source”');
  });
});

describe('repo list', () => {
  it('filters and sorts repos with no description, language or push date', async () => {
    const db = createDb({ seed: true });
    db.exec(`UPDATE repos SET description = NULL, language = NULL, pushed_at = NULL WHERE node_id IN ('R_demo_01', 'R_demo_07')`);
    await renderApp({ db });
    const rows = within(screen.getByRole('list', { name: 'Repositories' })).getAllByRole('listitem');
    // Recently updated first, so the two with no date come last.
    expect(rows.slice(-2).map((li) => li.querySelector('strong')!.textContent).sort()).toEqual(['budget-cli', 'dotfiles']);
    const filter = screen.getByRole('searchbox', { name: 'Filter repos' });
    fireEvent.input(filter, { target: { value: 'dotfiles' } });
    fireEvent.keyDown(filter, { key: 'a' }); // only Escape clears it
    expect(within(screen.getByRole('list', { name: 'Repositories' })).getAllByRole('listitem')).toHaveLength(1);
  });

  it('moves or also adds a group’s selected repos from the toolbar', async () => {
    await renderApp({ hash: '#/g/personal/websites' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select demo-user/personal-site' }));
    fireEvent.click(screen.getByRole('button', { name: /Move to/ }));
    expect(screen.getByRole('dialog', { name: 'Move 1 repo to…' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search groups' }), { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: /Also add to/ }));
    expect(screen.getByRole('dialog', { name: 'Add 1 repo to…' })).toBeTruthy();
  });

  it('opens the add palette with M outside a group', async () => {
    await renderApp();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select demo-user/dotfiles' }));
    fireEvent.keyDown(document.body, { key: 'm' });
    expect(screen.getByRole('dialog', { name: 'Add 1 repo to…' })).toBeTruthy();
  });
});

describe('palette', () => {
  it('closes with Ctrl+K, or a click outside it', async () => {
    await renderApp();
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    fireEvent.mouseDown(screen.getByRole('dialog'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.mouseDown(document.querySelector('.overlay')!);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('highlights the option under the mouse and ignores other keys', async () => {
    await renderApp();
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    const options = () => within(screen.getByRole('listbox')).getAllByRole('option');
    fireEvent.mouseEnter(options()[2]);
    expect(options()[2].getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search groups' }), { key: 'x' });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('adds nothing when creating the new group fails', async () => {
    const { db, fetchMock } = await renderApp();
    const real = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) =>
      init?.method === 'POST' && String(input).endsWith('/groups')
        ? Response.json({ error: 'No room.' }, { status: 400 })
        : real(input, init),
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select demo-user/dotfiles' }));
    fireEvent.keyDown(document.body, { key: 'a' });
    const input = screen.getByRole('textbox', { name: 'Search groups' });
    fireEvent.input(input, { target: { value: 'Config' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect((await toast()).textContent).toContain('No room.');
    await flush();
    expect(mutations(fetchMock)).toEqual(['POST /api/admin/groups']);
    expect(db.query('SELECT * FROM memberships WHERE repo_node_id = ?', 'R_demo_01')).toEqual([]);
  });
});

describe('editing', () => {
  it('saves once when Enter is followed by a blur', async () => {
    const { fetchMock } = await renderApp({ hash: '#/g/personal' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit description' }));
    const input = screen.getByRole('textbox', { name: 'description' });
    fireEvent.input(input, { target: { value: 'Mine' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    await toast();
    await flush();
    expect(mutations(fetchMock)).toEqual(['PATCH /api/admin/groups/6']);
  });

  it('starts editing with the space bar, and not with other keys', async () => {
    await renderApp({ hash: '#/g/personal' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Edit description' }), { key: 'x' });
    expect(screen.queryByRole('textbox', { name: 'description' })).toBeNull();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Edit description' }), { key: ' ' });
    expect(screen.getByRole('textbox', { name: 'description' })).toBeTruthy();
  });

  it('creates a group once when Enter is followed by a blur', async () => {
    const { fetchMock } = await renderApp();
    fireEvent.click(sidebar().getByRole('button', { name: 'New top-level group' }));
    const input = screen.getByRole('textbox', { name: 'New group name' });
    fireEvent.input(input, { target: { value: 'Games' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    await toast();
    await flush();
    expect(mutations(fetchMock)).toEqual(['POST /api/admin/groups']);
  });

  it('cancels a new subgroup with Escape', async () => {
    const { fetchMock } = await renderApp({ hash: '#/g/personal' });
    fireEvent.click(screen.getByRole('button', { name: 'New subgroup' }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'New group name' }), { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'New group name' })).toBeNull();
    await flush();
    expect(mutations(fetchMock)).toEqual([]);
  });

  it('leaves the icon alone when the same one is chosen, or nothing is typed', async () => {
    const { fetchMock } = await renderApp({ hash: '#/g/personal' });
    fireEvent.click(screen.getByRole('button', { name: 'Change icon for Personal' }));
    // A click inside the picker keeps it open.
    fireEvent.mouseDown(screen.getByRole('dialog', { name: 'Choose an icon' }));
    const custom = screen.getByRole('textbox', { name: 'Custom emoji' });
    fireEvent.keyDown(custom, { key: 'a' });
    fireEvent.keyDown(custom, { key: 'Enter', target: { value: '  ' } });
    expect(screen.getByRole('dialog', { name: 'Choose an icon' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use 🏠' }));
    expect(screen.queryByRole('dialog', { name: 'Choose an icon' })).toBeNull();
    await flush();
    expect(mutations(fetchMock)).toEqual([]);
  });
});

describe('drag and drop', () => {
  it('only shows a drop hint where the drop is allowed', async () => {
    await renderApp();
    let dt = dataTransfer();
    drag(repoRow('demo-user/dotfiles'), 'dragStart', dt);
    // Repos can't go to the top level, or to Ungrouped when they aren't in a group.
    drag(sectionHead(), 'dragOver', dt);
    expect(sectionHead().className).not.toContain('drop-into');
    drag(node('Ungrouped'), 'dragOver', dt);
    expect(node('Ungrouped').className).not.toContain('drop-into');

    dt = dataTransfer();
    drag(node('Homelab'), 'dragStart', dt);
    // Groups can't go to Ungrouped, but can go to the top level.
    drag(node('Ungrouped'), 'dragOver', dt);
    expect(node('Ungrouped').className).not.toContain('drop-into');
    drag(sectionHead(), 'dragOver', dt);
    expect(sectionHead().className).toContain('drop-into');
    const rootDrop = screen.getByText('Drop here to make it a top-level group');
    drag(rootDrop, 'dragOver', dt);
    expect(rootDrop.className).toContain('drop-into');
  });

  it('keeps the hint while moving within a target, and clears only its own', async () => {
    await renderApp();
    const dt = dataTransfer();
    drag(repoRow('demo-user/dotfiles'), 'dragStart', dt);
    const target = node('Open source');
    drag(target, 'dragOver', dt);
    drag(target, 'dragOver', dt);
    expect(target.className).toContain('drop-into');
    // Moving onto the label inside the link isn't leaving it.
    drag(target, 'dragLeave', dt, { relatedTarget: target.querySelector('.label') });
    expect(target.className).toContain('drop-into');
    // Leaving another target doesn't clear this one's hint.
    drag(node('Work'), 'dragLeave', dt, { relatedTarget: document.body });
    expect(target.className).toContain('drop-into');
    drag(target, 'dragLeave', dt, { relatedTarget: document.body });
    expect(target.className).not.toContain('drop-into');
  });

  it('ignores drops that aren’t allowed, or with nothing dragged', async () => {
    const { fetchMock } = await renderApp({ hash: '#/g/personal/websites' });
    drag(node('Websites'), 'drop', dataTransfer());
    const dt = dataTransfer();
    drag(repoRow('demo-user/personal-site'), 'dragStart', dt);
    drag(node('Websites'), 'drop', dt); // the group it came from
    await flush();
    expect(mutations(fetchMock)).toEqual([]);
  });

  it('hints at subgroup cards', async () => {
    await renderApp({ hash: '#/g/personal' });
    const dt = dataTransfer();
    drag(node('Open source'), 'dragStart', dt);
    const card = within(screen.getByRole('region', { name: 'Subgroups' })).getByText('Homelab').closest('a')!;
    drag(card, 'dragOver', dt);
    expect(card.className).toContain('drop-into');
  });

  it('does nothing on the public page', async () => {
    const { fetchMock } = await renderApp({ path: '/' });
    const dt = dataTransfer();
    const target = node('Open source');
    drag(target, 'dragOver', dt);
    drag(target, 'dragLeave', dt);
    drag(target, 'drop', dt);
    await flush();
    expect(target.className).not.toContain('drop-into');
    expect(mutations(fetchMock)).toEqual([]);
  });
});

describe('mobile drawer', () => {
  it('closes when the backdrop is tapped', async () => {
    await renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Show groups' }));
    fireEvent.click(document.querySelector('.nav-backdrop')!);
    expect(document.querySelector('.app')!.classList.contains('nav-open')).toBe(false);
  });
});
