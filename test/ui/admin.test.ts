// @vitest-environment happy-dom
import { createEvent, fireEvent, screen, waitFor, within } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';
import { createDb } from '../helpers/d1';
import { dataTransfer, flush, go, groupNames, mutations, renderApp } from './setup';

const sidebar = () => within(screen.getByRole('navigation', { name: 'Groups' }));
const repoList = () => within(screen.getByRole('list', { name: 'Repositories' }));
const toast = () => screen.findByRole('status');
const membersOf = (db: ReturnType<typeof createDb>, id: number) =>
  db.query<{ r: string }>('SELECT repo_node_id AS r FROM memberships WHERE group_id = ? ORDER BY r', id).map((m) => m.r);

describe('admin page', () => {
  it('lists every repo and the group tree', async () => {
    await renderApp();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('All repositories');
    expect(screen.getByText('32 repos across 9 groups.')).toBeTruthy();
    expect(repoList().getAllByRole('listitem')).toHaveLength(32);
    expect(sidebar().getByText('Homelab')).toBeTruthy();
    expect(sidebar().getByText('GitHub not connected')).toBeTruthy();
    await waitFor(() => expect(document.title).toBe('Admin · demo-user’s repos'));
  });

  it('opens a group with its breadcrumbs, subgroups and public status', async () => {
    await renderApp({ hash: '#/g/work/clients' });
    const crumbs = within(screen.getByRole('list', { name: 'Breadcrumbs' }));
    expect(crumbs.getAllByRole('link').map((a) => a.textContent)).toEqual(['All', 'Work']);
    const subs = within(screen.getByRole('region', { name: 'Subgroups' }));
    expect(subs.getByText('Acme')).toBeTruthy();
    expect(screen.getByText('0 repos here, 6 including subgroups')).toBeTruthy();
    expect(screen.getByText(/no public repos/)).toBeTruthy();
    await waitFor(() => expect(document.title).toMatch(/^Clients · Admin/));
  });

  it('shows a missing group as not found', async () => {
    await renderApp({ hash: '#/g/nope' });
    expect(screen.getByText('Group not found')).toBeTruthy();
  });

  it('lists ungrouped repos', async () => {
    await renderApp({ hash: '#/ungrouped' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Ungrouped');
    expect(repoList().getAllByRole('listitem')).toHaveLength(14);
  });

  it('filters, sorts and hides archived repos', async () => {
    await renderApp();
    const filter = screen.getByRole('searchbox', { name: 'Filter repos' });
    fireEvent.input(filter, { target: { value: 'rust' } });
    expect(repoList().getAllByRole('listitem').map((li) => li.querySelector('strong')!.textContent)).toEqual([
      'markdown-lint',
      'budget-cli',
    ]);
    fireEvent.change(screen.getByRole('combobox', { name: 'Sort' }), { target: { value: 'name' } });
    expect(repoList().getAllByRole('listitem').map((li) => li.querySelector('strong')!.textContent)).toEqual([
      'budget-cli',
      'markdown-lint',
    ]);
    fireEvent.keyDown(filter, { key: 'Escape' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Sort' }), { target: { value: 'stars' } });
    expect(repoList().getAllByRole('listitem')[0].textContent).toContain('markdown-lint');
    fireEvent.click(screen.getByLabelText('Hide archived'));
    expect(repoList().getAllByRole('listitem')).toHaveLength(30);
    fireEvent.input(filter, { target: { value: 'zzz' } });
    expect(screen.getByText('Nothing matches.')).toBeTruthy();
  });

  it('filters by owner, listing your own account first', async () => {
    await renderApp();
    const owner = screen.getByRole('combobox', { name: 'Owner' });
    expect(within(owner).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'All owners',
      'demo-user',
      'acme-corp',
      'globex',
      'oss-collective',
      'work-org',
    ]);
    expect(repoList().getAllByText('acme-corp/')).toHaveLength(5);
    fireEvent.change(owner, { target: { value: 'globex' } });
    expect(repoList().getAllByRole('listitem').map((li) => li.querySelector('a')!.textContent)).toEqual([
      expect.stringMatching(/^globex\//),
      expect.stringMatching(/^globex\//),
    ]);
    fireEvent.change(owner, { target: { value: '' } });
    expect(repoList().getAllByRole('listitem')).toHaveLength(32);
  });

  it('leaves out the owner filter and prefix when every repo has one owner', async () => {
    const db = createDb({ seed: true });
    db.exec(`DELETE FROM repos WHERE owner <> 'demo-user'`);
    await renderApp({ db });
    expect(screen.queryByRole('combobox', { name: 'Owner' })).toBeNull();
    expect(repoList().queryByText('demo-user/')).toBeNull();
  });

  it('includes repos from subgroups when asked', async () => {
    await renderApp({ hash: '#/g/work' });
    expect(screen.getAllByRole('listitem').filter((li) => li.classList.contains('repo'))).toHaveLength(1);
    fireEvent.click(screen.getByLabelText('Include subgroups'));
    expect(repoList().getAllByRole('listitem')).toHaveLength(9);
  });

  it('remembers the sort order and checkboxes, but not the filter, after a refresh', async () => {
    const sort = () => (screen.getByRole('combobox', { name: 'Sort' }) as HTMLElement & { value: string });
    const box = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
    const names = () => repoList().getAllByRole('listitem').map((li) => li.querySelector('strong')!.textContent);

    const first = await renderApp({ hash: '#/g/work' });
    fireEvent.change(sort(), { target: { value: 'name' } });
    fireEvent.click(box('Include subgroups'));
    fireEvent.click(box('Hide archived'));
    const shown = names();
    fireEvent.input(screen.getByRole('searchbox', { name: 'Filter repos' }), { target: { value: 'zzz' } });
    await flush();
    first.unmount();

    const second = await renderApp({ hash: '#/g/work' });
    expect(sort().value).toBe('name');
    expect(box('Include subgroups').checked).toBe(true);
    expect(box('Hide archived').checked).toBe(true);
    expect(names()).toEqual(shown);
    fireEvent.click(box('Include subgroups'));
    fireEvent.click(box('Hide archived'));
    await flush();
    second.unmount();

    await renderApp({ hash: '#/g/work' });
    expect(sort().value).toBe('name');
    expect(box('Include subgroups').checked).toBe(false);
    expect(box('Hide archived').checked).toBe(false);
  });

  it('creates a group from the sidebar, and undoes it from the toast', async () => {
    const { db } = await renderApp();
    fireEvent.click(sidebar().getByRole('button', { name: 'New top-level group' }));
    const input = screen.getByRole('textbox', { name: 'New group name' });
    fireEvent.input(input, { target: { value: 'Games' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect((await toast()).textContent).toContain('Created “Games”');
    expect(await sidebar().findByText('Games')).toBeTruthy();
    expect(groupNames(db)).toContain('Games');

    fireEvent.click(within(await toast()).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Undid: Create group “Games”'));
    expect(groupNames(db)).not.toContain('Games');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('cancels a new group with Escape', async () => {
    const { db, fetchMock } = await renderApp();
    fireEvent.click(sidebar().getByRole('button', { name: 'New top-level group' }));
    const input = screen.getByRole('textbox', { name: 'New group name' });
    fireEvent.input(input, { target: { value: 'Games' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'New group name' })).toBeNull();
    await flush();
    expect(mutations(fetchMock)).toEqual([]);
    expect(groupNames(db)).toHaveLength(9);
  });

  it('creates a subgroup', async () => {
    const { db } = await renderApp({ hash: '#/g/personal' });
    fireEvent.click(screen.getByRole('button', { name: 'New subgroup' }));
    const input = screen.getByRole('textbox', { name: 'New group name' });
    fireEvent.input(input, { target: { value: 'Music' } });
    fireEvent.blur(input);
    await toast();
    expect(db.query('SELECT parent_id FROM groups WHERE name = ?', 'Music')).toEqual([{ parent_id: 6 }]);
  });

  it('renames a group and follows it to its new address', async () => {
    const { db } = await renderApp({ hash: '#/g/personal/homelab' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit group name' }));
    const input = screen.getByRole('textbox', { name: 'group name' });
    fireEvent.input(input, { target: { value: 'Home Lab' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(location.hash).toBe('#/g/personal/home-lab'));
    expect(db.query('SELECT slug FROM groups WHERE id = 7')).toEqual([{ slug: 'home-lab' }]);
  });

  it('edits a description, and Escape cancels an edit', async () => {
    const { db, fetchMock } = await renderApp({ hash: '#/g/personal' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit description' }));
    let input = screen.getByRole('textbox', { name: 'description' });
    fireEvent.input(input, { target: { value: 'Mine' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    await flush();
    expect(mutations(fetchMock)).toEqual([]);
    expect(db.query('SELECT description FROM groups WHERE id = 6')).toEqual([{ description: null }]);

    fireEvent.keyDown(screen.getByRole('button', { name: 'Edit description' }), { key: 'Enter' });
    input = screen.getByRole('textbox', { name: 'description' });
    fireEvent.input(input, { target: { value: 'Mine' } });
    fireEvent.blur(input);
    await waitFor(() => expect(db.query('SELECT description FROM groups WHERE id = 6')).toEqual([{ description: 'Mine' }]));
  });

  it('changes a group’s icon', async () => {
    const { db } = await renderApp({ hash: '#/g/personal' });
    const icon = () => db.query<{ icon: string | null }>('SELECT icon FROM groups WHERE id = 6')[0].icon;
    fireEvent.click(screen.getByRole('button', { name: 'Change icon for Personal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use 🚀' }));
    await waitFor(() => expect(icon()).toBe('🚀'));

    fireEvent.click(screen.getByRole('button', { name: 'Change icon for Personal' }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Custom emoji' }), { key: 'Enter', target: { value: '🦀' } });
    await waitFor(() => expect(icon()).toBe('🦀'));

    fireEvent.click(screen.getByRole('button', { name: 'Change icon for Personal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use folder' }));
    await waitFor(() => expect(icon()).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Change icon for Personal' }));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Choose an icon' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change icon for Personal' }));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('dialog', { name: 'Choose an icon' })).toBeNull();
  });

  it('hides a group from the public page', async () => {
    const { db } = await renderApp({ hash: '#/g/personal' });
    expect(screen.getByText('Shown on the public page.')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Hide from public page'));
    expect(await screen.findByText(/Hidden from the public page, along with/)).toBeTruthy();
    expect(db.query('SELECT public_hidden FROM groups WHERE id = 6')).toEqual([{ public_hidden: 1 }]);
    await go('#/g/personal/websites');
    expect(await screen.findByText('Not on the public page because “Personal” is hidden.')).toBeTruthy();
  });

  it('deletes a group after confirming, and goes to its parent', async () => {
    const { db, fetchMock } = await renderApp({ hash: '#/g/personal/homelab' });
    const confirm = vi.fn((_message: string) => false);
    vi.stubGlobal('confirm', confirm);
    fireEvent.click(screen.getByRole('button', { name: 'Delete group' }));
    await flush();
    expect(mutations(fetchMock)).toEqual([]);
    expect(groupNames(db)).toContain('Homelab');

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete group' }));
    expect((await toast()).textContent).toContain('Deleted “Homelab”');
    expect(groupNames(db)).not.toContain('Homelab');
    expect(location.hash).toBe('#/g/personal');
  });

  it('mentions subgroups when deleting a top-level group', async () => {
    await renderApp({ hash: '#/g/personal' });
    const confirm = vi.fn((_message: string) => true);
    vi.stubGlobal('confirm', confirm);
    fireEvent.click(screen.getByRole('button', { name: 'Delete group' }));
    expect(confirm.mock.calls[0][0]).toMatch(/^Delete “Personal” and its 2 subgroups\?/);
    await toast();
    expect(location.hash).toBe('#/');
  });

  it('adds selected repos to a group through the palette', async () => {
    const { db } = await renderApp();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select demo-user/dotfiles' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select demo-user/scratch' }));
    expect(screen.getByText('2 selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Add to group/ }));
    const palette = within(screen.getByRole('dialog', { name: 'Add 2 repos to…' }));
    fireEvent.input(palette.getByRole('textbox', { name: 'Search groups' }), { target: { value: 'open' } });
    fireEvent.click(palette.getByText('Open source'));
    expect((await toast()).textContent).toContain('Added 2 repos to “Open source”');
    expect(membersOf(db, 9)).toEqual(expect.arrayContaining(['R_demo_01', 'R_demo_16']));
  });

  it('creates a group from the palette and adds the repos to it', async () => {
    const { db } = await renderApp();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select demo-user/dotfiles' }));
    fireEvent.keyDown(document.body, { key: 'a' });
    const input = screen.getByRole('textbox', { name: 'Search groups' });
    fireEvent.input(input, { target: { value: 'Config' } });
    expect(screen.getByText('Create “Config” as a new top-level group')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(db.query('SELECT id FROM groups WHERE name = ?', 'Config')).toHaveLength(1));
    const [{ id }] = db.query<{ id: number }>('SELECT id FROM groups WHERE name = ?', 'Config');
    await waitFor(() => expect(membersOf(db, id)).toEqual(['R_demo_01']));
  });

  it('moves selected repos out of a group with the keyboard', async () => {
    const { db } = await renderApp({ hash: '#/g/personal/websites' });
    fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
    expect(screen.getByText('3 selected')).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'm' });
    const input = screen.getByRole('textbox', { name: 'Search groups' });
    expect(screen.getByRole('dialog', { name: 'Move 3 repos to…' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Personal \/ Websites/ })).toBeNull();
    fireEvent.input(input, { target: { value: 'homelab' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect((await toast()).textContent).toContain('Moved 3 repos to “Homelab”');
    expect(membersOf(db, 8)).toEqual([]);
  });

  it('removes selected repos from a group', async () => {
    const { db } = await renderApp({ hash: '#/g/personal/websites' });
    const items = repoList().getAllByRole('listitem');
    fireEvent.click(items[0]);
    fireEvent.click(items[2], { shiftKey: true });
    expect(screen.getByText('3 selected')).toBeTruthy();
    fireEvent.click(items[1]); // toggles one off
    expect(screen.getByText('2 selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove from this group' }));
    expect((await toast()).textContent).toContain('Removed 2 repos from “Websites”');
    expect(membersOf(db, 8)).toHaveLength(1);
  });

  it('clears the selection with Escape or the Clear button', async () => {
    await renderApp();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select demo-user/dotfiles' }));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByText('1 selected')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select demo-user/dotfiles' }));
    fireEvent.click(screen.getByRole('button', { name: /Clear/ }));
    expect(screen.queryByText('1 selected')).toBeNull();
  });

  it('jumps to a group with Ctrl+K', async () => {
    await renderApp();
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    const input = screen.getByRole('textbox', { name: 'Search groups' });
    fireEvent.input(input, { target: { value: 'web' } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(location.hash).toBe('#/g/personal/websites'));
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
    fireEvent.input(screen.getByRole('textbox', { name: 'Search groups' }), { target: { value: 'ungrouped' } });
    fireEvent.click(screen.getByRole('option', { name: 'Ungrouped' }));
    await waitFor(() => expect(location.hash).toBe('#/ungrouped'));

    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    fireEvent.input(screen.getByRole('textbox', { name: 'Search groups' }), { target: { value: 'zzz' } });
    expect(screen.getByText('No matching groups')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search groups' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('undoes with Ctrl+Z and the toolbar button', async () => {
    const { db } = await renderApp({ hash: '#/g/personal' });
    expect(screen.getByRole('button', { name: /Undo/ }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByLabelText('Hide from public page'));
    await toast();
    await flush();
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Undid:'));
    expect(db.query('SELECT public_hidden FROM groups WHERE id = 6')).toEqual([{ public_hidden: 0 }]);

    fireEvent.click(screen.getByLabelText('Hide from public page'));
    await waitFor(() => expect(screen.getByRole('button', { name: /↶ Undo/ }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: /↶ Undo/ }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Undid:'));
    await flush();
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Nothing to undo.'));
  });

  it('focuses the filter with /', async () => {
    await renderApp();
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Filter repos' }));
  });

  it('collapses groups in the tree and remembers it', async () => {
    await renderApp();
    expect(sidebar().getByText('Homelab')).toBeTruthy();
    fireEvent.click(sidebar().getByRole('button', { name: 'Collapse Personal' }));
    expect(sidebar().queryByText('Homelab')).toBeNull();
    expect(localStorage.getItem('repo-groups:collapsed')).toBe('[6]');
    fireEvent.click(sidebar().getByRole('button', { name: 'Expand Personal' }));
    expect(sidebar().getByText('Homelab')).toBeTruthy();
  });

  it('opens and closes the mobile drawer', async () => {
    await renderApp();
    const app = document.querySelector('.app')!;
    fireEvent.click(screen.getByRole('button', { name: 'Show groups' }));
    expect(app.classList.contains('nav-open')).toBe(true);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(app.classList.contains('nav-open')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Show groups' }));
    fireEvent.click(sidebar().getByRole('button', { name: 'Close groups' }));
    expect(app.classList.contains('nav-open')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Show groups' }));
    fireEvent.click(sidebar().getByText('Homelab'));
    expect(app.classList.contains('nav-open')).toBe(false);
  });

  it('drags a repo onto a group to add it, and out to Ungrouped to remove it', async () => {
    const { db } = await renderApp();
    const row = screen.getByRole('checkbox', { name: 'Select demo-user/dotfiles' }).closest('li')!;
    const target = sidebar().getByText('Open source').closest('a')!;
    let dt = dataTransfer();
    fireEvent.dragStart(row, { dataTransfer: dt });
    fireEvent.dragOver(target, { dataTransfer: dt });
    expect(target.classList.contains('drop-into')).toBe(true);
    fireEvent.drop(target, { dataTransfer: dt });
    expect((await toast()).textContent).toContain('Added 1 repo to “Open source”');
    expect(membersOf(db, 9)).toContain('R_demo_01');

    await go('#/g/open-source');
    const moved = await waitFor(() => screen.getByRole('checkbox', { name: 'Select demo-user/dotfiles' }).closest('li')!);
    dt = dataTransfer();
    fireEvent.dragStart(moved, { dataTransfer: dt });
    const ungrouped = sidebar().getByText('Ungrouped').closest('a')!;
    fireEvent.dragOver(ungrouped, { dataTransfer: dt });
    fireEvent.dragLeave(ungrouped, { dataTransfer: dt });
    fireEvent.drop(ungrouped, { dataTransfer: dt });
    await waitFor(() => expect(membersOf(db, 9)).not.toContain('R_demo_01'));
  });

  it('drags a selection of repos from one group to another', async () => {
    const { db } = await renderApp({ hash: '#/g/personal/websites' });
    fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
    const dt = dataTransfer();
    fireEvent.dragStart(repoList().getAllByRole('listitem')[0], { dataTransfer: dt });
    expect(dt.setDragImage).toHaveBeenCalled();
    // Not onto the group they came from.
    const own = sidebar().getByText('Websites').closest('a')!;
    fireEvent.dragOver(own, { dataTransfer: dt });
    expect(own.classList.contains('drop-into')).toBe(false);
    fireEvent.drop(sidebar().getByText('Homelab').closest('a')!, { dataTransfer: dt });
    expect((await toast()).textContent).toContain('Moved 3 repos to “Homelab”');
    expect(membersOf(db, 8)).toEqual([]);
  });

  it('drags groups to nest, reorder and un-nest them', async () => {
    const { db } = await renderApp();
    const node = (name: string) => sidebar().getByText(name).closest('a')!;
    const rect = { top: 0, height: 20, left: 0, width: 100, right: 100, bottom: 20, x: 0, y: 0, toJSON() {} };
    const drag = async (name: string, onto: Element, clientY: number) => {
      const dt = dataTransfer();
      fireEvent.dragStart(node(name), { dataTransfer: dt });
      vi.spyOn(onto, 'getBoundingClientRect').mockReturnValue(rect as DOMRect);
      at(onto, 'dragOver', dt, clientY);
      at(onto, 'drop', dt, clientY);
      await waitFor(() => expect(screen.getByRole('status').textContent).toContain(`Moved “${name}”`));
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    };
    // happy-dom's DragEvent drops clientY from its init, so set it on the event.
    const at = (el: Element, type: 'dragOver' | 'drop', dt: object, clientY: number) => {
      const ev = createEvent[type](el, { dataTransfer: dt });
      Object.defineProperty(ev, 'clientY', { value: clientY });
      fireEvent(el, ev);
    };
    const row = (id: number) => db.query<{ parent_id: number | null; position: number }>('SELECT parent_id, position FROM groups WHERE id = ?', id)[0];

    await drag('Open source', node('Personal'), 10); // into
    expect(row(9).parent_id).toBe(6);
    await drag('Open source', node('Work'), 1); // before Work
    expect(row(9)).toEqual({ parent_id: null, position: 0 });
    await drag('Open source', node('Work'), 19); // after Work, before Personal
    expect(row(9)).toEqual({ parent_id: null, position: 1.5 });
    await drag('Open source', node('Personal'), 19); // after the last one
    expect(row(9)).toEqual({ parent_id: null, position: 3 });

    // A group can't go inside its own subgroup.
    const dt = dataTransfer();
    fireEvent.dragStart(node('Personal'), { dataTransfer: dt });
    at(node('Homelab'), 'dragOver', dt, 10);
    expect(node('Homelab').className).not.toMatch(/drop-/);
    // The root drop zone appears while dragging a group.
    fireEvent.dragStart(node('Homelab'), { dataTransfer: dt });
    fireEvent.drop(await screen.findByText('Drop here to make it a top-level group'), { dataTransfer: dt });
    await waitFor(() => expect(row(7).parent_id).toBeNull());
    fireEvent.dragEnd(node('Homelab'));
  });

  it('drags a subgroup card onto another', async () => {
    const { db } = await renderApp({ hash: '#/g/work/clients' });
    const subs = within(screen.getByRole('region', { name: 'Subgroups' }));
    const dt = dataTransfer();
    fireEvent.dragStart(subs.getByText('Globex').closest('a')!, { dataTransfer: dt });
    fireEvent.drop(subs.getByText('Acme').closest('a')!, { dataTransfer: dt });
    await waitFor(() => expect(db.query('SELECT parent_id FROM groups WHERE id = 4')).toEqual([{ parent_id: 3 }]));
  });

  it('shows errors from the server in the toast', async () => {
    const { fetchMock } = await renderApp({ hash: '#/g/personal' });
    fetchMock.mockImplementationOnce(async () => Response.json({ error: 'Database is on fire.' }, { status: 500 }));
    fireEvent.click(screen.getByLabelText('Hide from public page'));
    const t = await toast();
    expect(t.textContent).toContain('Database is on fire.');
    expect(t.classList.contains('error')).toBe(true);
  });
});

describe('sync', () => {
  it('reports a failed sync', async () => {
    await renderApp({ vars: { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: '-----BEGIN RSA PRIVATE KEY-----' } });
    expect(sidebar().getByText('Not synced yet')).toBeTruthy();
    fireEvent.click(sidebar().getByRole('button', { name: 'Sync now' }));
    expect((await toast()).textContent).toMatch(/Sync had problems: .*PKCS#1/);
    expect(sidebar().getByText(/^Problem:/)).toBeTruthy();
  });

  it('reports a successful sync', async () => {
    const db = createDb({ seed: true });
    db.exec(`INSERT INTO sync_runs (started_at, finished_at, trigger, ok, repo_count, accounts, gone_count)
             VALUES ('2026-12-01', '2026-12-01T00:00:00Z', 'cron', 1, 32, '["demo-user"]', 0)`);
    const { fetchMock } = await renderApp({ db, vars: { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: 'k' } });
    expect(sidebar().getByText('32 repos from demo-user')).toBeTruthy();
    fetchMock.mockImplementationOnce(async () =>
      Response.json({ ok: true, repoCount: 30, accounts: ['demo-user', 'org'], goneCount: 2, error: null }),
    );
    fireEvent.click(sidebar().getByRole('button', { name: 'Sync now' }));
    expect((await toast()).textContent).toContain('Synced 30 repos from demo-user, org, 2 repos no longer on GitHub');
  });

  it('asks about accounts the app was installed on, and syncs after the answer', async () => {
    const db = createDb({ seed: true });
    db.exec(`INSERT INTO accounts (login, type, status, seen_at) VALUES
               ('acme-corp', 'Organization', 'pending', '2026-12-01'),
               ('stranger', 'User', 'pending', '2026-12-01'),
               ('globex', 'Organization', 'included', '2026-12-01')`);
    await renderApp({ db, vars: { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: 'not a key' } });
    const acme = within(sidebar().getByRole('group', { name: 'Installed on acme-corp' }));
    expect(acme.getByText(/\(org\)\. Include its repos\?/)).toBeTruthy();
    expect(sidebar().queryByRole('group', { name: 'Installed on globex' })).toBeNull();

    fireEvent.click(acme.getByRole('button', { name: 'Include' }));
    // The sync that follows fails here, on the fake key, but it ran.
    expect((await toast()).textContent).toMatch(/Sync had problems/);
    expect(db.query('SELECT status FROM accounts WHERE login = ?', 'acme-corp')).toEqual([{ status: 'included' }]);
    expect(sidebar().queryByRole('group', { name: 'Installed on acme-corp' })).toBeNull();

    fireEvent.click(within(sidebar().getByRole('group', { name: 'Installed on stranger' })).getByRole('button', { name: 'Ignore' }));
    await waitFor(() => expect(sidebar().queryByRole('group', { name: 'Installed on stranger' })).toBeNull());
    expect(db.query('SELECT status FROM accounts WHERE login = ?', 'stranger')).toEqual([{ status: 'ignored' }]);
  });

  it('reports a failed answer about an account', async () => {
    const db = createDb({ seed: true });
    db.exec(`INSERT INTO accounts (login, status, seen_at) VALUES ('acme-corp', 'pending', '2026-12-01')`);
    const { fetchMock } = await renderApp({ db, vars: { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: 'k' } });
    fetchMock.mockImplementationOnce(async () => Response.json({ error: 'No such account.' }, { status: 404 }));
    fireEvent.click(sidebar().getByRole('button', { name: 'Include' }));
    expect((await toast()).textContent).toContain('No such account.');
    expect(db.query('SELECT count(*) AS n FROM sync_runs')).toEqual([{ n: 0 }]);
  });

  it('reports a sync request that fails outright', async () => {
    const { fetchMock } = await renderApp({ vars: { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: 'k' } });
    fetchMock.mockImplementationOnce(async () => new Response('', { status: 502 }));
    fireEvent.click(sidebar().getByRole('button', { name: 'Sync now' }));
    expect((await toast()).textContent).toContain('Request failed (502)');
  });
});

describe('loading', () => {
  it('offers to retry when the state can’t load', async () => {
    const db = createDb({ seed: true });
    db.exec('DROP TABLE changes');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { render, screen: s } = await import('@testing-library/preact');
    const { h } = await import('preact');
    const { App } = await import('../../src/client/App');
    const { testWorker } = await import('../helpers/worker');
    history.replaceState(null, '', '/admin');
    const w = testWorker(db);
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const res = await w.request(init?.method ?? 'GET', input);
      return Response.json(res.data, { status: res.status });
    });
    render(h(App, {}));
    expect(await s.findByText(/Couldn’t load your groups: Something went wrong/)).toBeTruthy();
    db.exec('CREATE TABLE changes (id INTEGER PRIMARY KEY, at TEXT, label TEXT, undo TEXT, undone INTEGER DEFAULT 0)');
    fireEvent.click(s.getByRole('button', { name: 'Try again' }));
    expect(await s.findByRole('navigation', { name: 'Groups' })).toBeTruthy();
  });
});
