import { describe, expect, it } from 'vitest';
import { publicStatuses } from '../../src/shared/visibility';

const g = (id: number, parentId: number | null, hidden = false) => ({ id, parentId, hidden });
const m = (groupId: number, repoId: string) => ({ groupId, repoId });
const isPublic = (id: string) => id.startsWith('pub');

describe('publicStatuses', () => {
  it('shows a group that directly contains a public repo', () => {
    const s = publicStatuses([g(1, null)], [m(1, 'pub1')], isPublic);
    expect(s.get(1)).toBe('public');
  });

  it('marks a group with only private repos, or none, as having nothing public', () => {
    const s = publicStatuses([g(1, null), g(2, null)], [m(1, 'priv1')], isPublic);
    expect(s.get(1)).toBe('no-public-repos');
    expect(s.get(2)).toBe('no-public-repos');
  });

  it('shows ancestors of a group with a public repo', () => {
    const s = publicStatuses([g(1, null), g(2, 1), g(3, 2)], [m(3, 'pub1')], isPublic);
    expect([...s.values()]).toEqual(['public', 'public', 'public']);
  });

  it('hides a group by its own switch, and everything under it', () => {
    const s = publicStatuses([g(1, null, true), g(2, 1), g(3, 2)], [m(1, 'pub1'), m(3, 'pub2')], isPublic);
    expect(s.get(1)).toBe('hidden');
    expect(s.get(2)).toBe('parent-hidden');
    expect(s.get(3)).toBe('parent-hidden');
  });

  it('does not show a parent whose only public content is in a hidden subgroup', () => {
    const s = publicStatuses([g(1, null), g(2, 1, true)], [m(2, 'pub1')], isPublic);
    expect(s.get(1)).toBe('no-public-repos');
    expect(s.get(2)).toBe('hidden');
  });

  it('treats a group whose parent is missing as top level', () => {
    const s = publicStatuses([g(2, 99)], [m(2, 'pub1')], isPublic);
    expect(s.get(2)).toBe('public');
  });

  it('survives a corrupt parent cycle', () => {
    const s = publicStatuses([g(1, 2), g(2, 1)], [], isPublic);
    expect(s.get(1)).toBe('no-public-repos');
    expect(s.get(2)).toBe('no-public-repos');
  });
});
