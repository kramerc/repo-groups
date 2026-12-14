// Which groups appear on the public page. Shared by the Worker (which filters
// what it sends to visitors) and the admin UI (which explains each group's status).

export type PublicStatus =
  | 'public' // shown on the public page
  | 'hidden' // hidden from the public page by its own switch
  | 'parent-hidden' // a group above it is hidden
  | 'no-public-repos'; // nothing public inside it, so there's nothing to show

interface G {
  id: number;
  parentId: number | null;
  hidden: boolean;
}

export function publicStatuses(
  groups: G[],
  memberships: { groupId: number; repoId: string }[],
  isPublicRepo: (repoId: string) => boolean,
): Map<number, PublicStatus> {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const kids = new Map<number | null, G[]>();
  for (const g of groups) (kids.get(g.parentId) ?? kids.set(g.parentId, []).get(g.parentId)!).push(g);

  const directPublic = new Set<number>();
  for (const m of memberships) if (isPublicRepo(m.repoId)) directPublic.add(m.groupId);

  const hiddenBy = new Map<number, 'self' | 'parent' | null>();
  const hiddenOf = (id: number, depth = 0): 'self' | 'parent' | null => {
    const cached = hiddenBy.get(id);
    if (cached !== undefined) return cached;
    const g = byId.get(id)!;
    let v: 'self' | 'parent' | null = g.hidden ? 'self' : null;
    if (!v && g.parentId !== null && byId.has(g.parentId) && depth < 100) {
      v = hiddenOf(g.parentId, depth + 1) ? 'parent' : null;
    }
    hiddenBy.set(id, v);
    return v;
  };

  const visible = new Map<number, boolean>();
  const isVisible = (id: number, depth = 0): boolean => {
    const cached = visible.get(id);
    if (cached !== undefined) return cached;
    visible.set(id, false); // guards against a corrupt cycle
    const v =
      !hiddenOf(id) &&
      (directPublic.has(id) || (depth < 100 && (kids.get(id) ?? []).some((c) => isVisible(c.id, depth + 1))));
    visible.set(id, v);
    return v;
  };

  const out = new Map<number, PublicStatus>();
  for (const g of groups) {
    const h = hiddenOf(g.id);
    out.set(g.id, h === 'self' ? 'hidden' : h === 'parent' ? 'parent-hidden' : isVisible(g.id) ? 'public' : 'no-public-repos');
  }
  return out;
}
