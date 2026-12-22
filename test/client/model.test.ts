import { describe, expect, it } from 'vitest';
import { buildModel } from '../../src/client/model';
import type { Group, Repo, State } from '../../src/shared/types';

const repo = (id: string, name = id): Repo => ({
  id,
  owner: 'me',
  name,
  fullName: `me/${name}`,
  private: false,
  archived: false,
  fork: false,
  description: null,
  language: null,
  topics: [],
  stars: 0,
  pushedAt: null,
  url: `https://github.com/me/${name}`,
});

const group = (id: number, parentId: number | null, slug: string, position: number, name = slug): Group => ({
  id,
  parentId,
  slug,
  name,
  description: null,
  icon: null,
  position,
  hidden: false,
});

function state(overrides: Partial<State> = {}): State {
  return {
    mode: 'admin',
    user: 'me',
    owners: ['me'],
    accounts: [],
    sync: { configured: false, last: null },
    repos: [repo('a'), repo('b'), repo('c'), repo('d')],
    groups: [
      group(1, null, 'work', 2, 'Work'),
      group(2, null, 'home', 1, 'Home'),
      group(3, 1, 'clients', 2, 'Clients'),
      group(4, 1, 'internal', 1, 'Internal'),
      group(5, 3, 'acme corp', 1, 'Acme Corp'),
    ],
    memberships: [
      { groupId: 1, repoId: 'a' },
      { groupId: 5, repoId: 'b' },
      { groupId: 4, repoId: 'b' },
      { groupId: 2, repoId: 'gone' }, // a membership for a repo that's no longer listed
    ],
    undoable: null,
    ...overrides,
  };
}

describe('buildModel', () => {
  const model = buildModel(state());

  it('indexes repos and groups by id', () => {
    expect(model.repoById.get('a')?.name).toBe('a');
    expect(model.groupById.get(3)?.name).toBe('Clients');
  });

  it('lists children in position order', () => {
    expect(model.children(null).map((g) => g.id)).toEqual([2, 1]);
    expect(model.children(1).map((g) => g.id)).toEqual([4, 3]);
    expect(model.children(5)).toEqual([]);
  });

  it('finds direct and nested repos, ignoring unknown repos', () => {
    expect([...model.directRepos(1)]).toEqual(['a']);
    expect([...model.directRepos(2)]).toEqual([]);
    expect([...model.allRepos(1)].sort()).toEqual(['a', 'b']);
    expect([...model.allRepos(3)]).toEqual(['b']);
    // Cached: the same set comes back.
    expect(model.allRepos(1)).toBe(model.allRepos(1));
  });

  it('lists the groups a repo is in', () => {
    expect(model.groupsOf('b').sort()).toEqual([4, 5]);
    expect(model.groupsOf('c')).toEqual([]);
  });

  it('builds the chain, link and label for a group', () => {
    expect(model.chain(5).map((g) => g.id)).toEqual([1, 3, 5]);
    expect(model.chain(99)).toEqual([]);
    expect(model.hrefOf(5)).toBe('#/g/work/clients/acme%20corp');
    expect(model.pathLabel(5)).toBe('Work / Clients / Acme Corp');
  });

  it('finds a group by its slug path', () => {
    expect(model.findByPath(['work', 'clients', 'acme corp'])?.id).toBe(5);
    expect(model.findByPath(['home'])?.id).toBe(2);
    expect(model.findByPath(['work', 'nope'])).toBeUndefined();
    expect(model.findByPath(['clients'])).toBeUndefined();
    expect(model.findByPath(['home', 'anything'])).toBeUndefined(); // Home has no subgroups
    expect(model.findByPath([])).toBeUndefined();
  });

  it('knows which groups are within others', () => {
    expect(model.isWithin(5, 1)).toBe(true);
    expect(model.isWithin(5, 5)).toBe(true);
    expect(model.isWithin(1, 5)).toBe(false);
    expect(model.isWithin(2, 1)).toBe(false);
  });

  it('lists repos in no group', () => {
    expect(model.ungrouped.map((r) => r.id)).toEqual(['c', 'd']);
  });

  it('lists the owners that have repos, in the state’s order', () => {
    const m = buildModel(
      state({
        owners: ['me', 'idle-org', 'org'],
        repos: [{ ...repo('a'), owner: 'org' }, repo('b'), { ...repo('c'), owner: 'stray' }],
      }),
    );
    expect(m.repoOwners).toEqual(['me', 'org', 'stray']);
  });

  it('stops following a corrupt parent cycle', () => {
    const looped = buildModel(state({ groups: [group(1, 2, 'a', 1), group(2, 1, 'b', 1)], memberships: [] }));
    expect(looped.chain(1).length).toBeLessThanOrEqual(101);
  });
});
