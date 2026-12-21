import type { Group, Repo, State } from '../shared/types';

/** Lookups derived from the server state. Rebuilt whenever the state changes. */
export interface Model {
  state: State;
  repoById: Map<string, Repo>;
  groupById: Map<number, Group>;
  children(parentId: number | null): Group[];
  /** Repos placed directly in this group. */
  directRepos(groupId: number): Set<string>;
  /** Repos in this group or any of its subgroups. */
  allRepos(groupId: number): Set<string>;
  groupsOf(repoId: string): number[];
  /** The group's ancestors and itself, top level first. */
  chain(groupId: number): Group[];
  hrefOf(groupId: number): string;
  pathLabel(groupId: number): string;
  findByPath(slugs: string[]): Group | undefined;
  /** True if `id` is `ancestorId` or somewhere inside it. */
  isWithin(id: number, ancestorId: number): boolean;
  ungrouped: Repo[];
  /** Accounts that own at least one repo here, in the order of state.owners. */
  repoOwners: string[];
}

export function buildModel(state: State): Model {
  const repoById = new Map(state.repos.map((r) => [r.id, r]));
  const groupById = new Map(state.groups.map((g) => [g.id, g]));

  const kids = new Map<number | null, Group[]>();
  for (const g of state.groups) {
    const list = kids.get(g.parentId) ?? [];
    list.push(g);
    kids.set(g.parentId, list);
  }
  for (const list of kids.values()) list.sort((a, b) => a.position - b.position);

  const direct = new Map<number, Set<string>>();
  const repoGroups = new Map<string, number[]>();
  for (const m of state.memberships) {
    if (!repoById.has(m.repoId)) continue;
    (direct.get(m.groupId) ?? direct.set(m.groupId, new Set()).get(m.groupId)!).add(m.repoId);
    (repoGroups.get(m.repoId) ?? repoGroups.set(m.repoId, []).get(m.repoId)!).push(m.groupId);
  }

  const allCache = new Map<number, Set<string>>();
  const allRepos = (id: number): Set<string> => {
    const hit = allCache.get(id);
    if (hit) return hit;
    const set = new Set(direct.get(id));
    for (const child of kids.get(id) ?? []) for (const r of allRepos(child.id)) set.add(r);
    allCache.set(id, set);
    return set;
  };

  const chain = (id: number): Group[] => {
    const out: Group[] = [];
    for (let g = groupById.get(id); g; g = g.parentId === null ? undefined : groupById.get(g.parentId)) {
      out.unshift(g);
      if (out.length > 100) break; // guards against a corrupt cycle
    }
    return out;
  };

  const withRepos = new Set(state.repos.map((r) => r.owner));
  const repoOwners = [...state.owners.filter((o) => withRepos.has(o)), ...[...withRepos].filter((o) => !state.owners.includes(o))];

  return {
    state,
    repoById,
    groupById,
    children: (parentId) => kids.get(parentId) ?? [],
    directRepos: (id) => direct.get(id) ?? new Set(),
    allRepos,
    groupsOf: (repoId) => repoGroups.get(repoId) ?? [],
    chain,
    hrefOf: (id) => '#/g/' + chain(id).map((g) => encodeURIComponent(g.slug)).join('/'),
    pathLabel: (id) => chain(id).map((g) => g.name).join(' / '),
    findByPath(slugs) {
      let parent: number | null = null;
      let found: Group | undefined;
      for (const slug of slugs) {
        found = (kids.get(parent) ?? []).find((g) => g.slug === slug);
        if (!found) return undefined;
        parent = found.id;
      }
      return found;
    },
    isWithin: (id, ancestorId) => chain(id).some((g) => g.id === ancestorId),
    ungrouped: state.repos.filter((r) => !repoGroups.has(r.id)),
    repoOwners,
  };
}
