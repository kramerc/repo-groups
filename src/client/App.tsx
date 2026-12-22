import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { RepoAction, State } from '../shared/types';
import { api } from './api';
import type { Actions, AppContext, DragPayload, DropPos, DropTarget, PaletteMode, Route } from './ctx';
import { AppCtx, dropKey } from './ctx';
import type { ListOptions } from './MainView';
import { MainView, SORT_KEYS } from './MainView';
import { buildModel } from './model';
import { Palette } from './Palette';
import { Sidebar } from './Sidebar';
import { isTyping, plural, siteTitle } from './util';
import { publicStatuses } from '../shared/visibility';

function parseHash(): Route {
  const h = location.hash.replace(/^#\/?/, '');
  if (h === 'ungrouped') return { kind: 'ungrouped' };
  if (h.startsWith('g/')) return { kind: 'group', slugs: h.slice(2).split('/').filter(Boolean).map(decodeURIComponent) };
  return { kind: 'all' };
}

interface Toast {
  text: string;
  error?: boolean;
  undo?: boolean;
}

const COLLAPSED_KEY = 'repo-groups:collapsed';
const LIST_OPTIONS_KEY = 'repo-groups:list-options';

/** The list options saved in this browser. The filter text and owner aren't saved, so they always start empty. */
function loadListOptions(): ListOptions {
  let saved: Partial<ListOptions> | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(LIST_OPTIONS_KEY) || 'null');
  } catch {
    // Unreadable: use the defaults.
  }
  return {
    filter: '',
    owner: '',
    sort: SORT_KEYS.find((k) => k === saved?.sort) ?? 'updated',
    includeSubgroups: saved?.includeSubgroups === true,
    hideArchived: saved?.hideArchived === true,
  };
}

export function App() {
  const [state, setState] = useState<State | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [route, setRoute] = useState<Route>(parseHash);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [options, setOptionsState] = useState<ListOptions>(loadListOptions);
  const [palette, setPalette] = useState<PaletteMode | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [dragging, setDragging] = useState<DragPayload | null>(null);
  const [dropHint, setDropHint] = useState<{ key: string; pos: DropPos } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<number>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) || '[]'));
    } catch {
      return new Set();
    }
  });

  const dragRef = useRef<DragPayload | null>(null);
  const filterRef = useRef<HTMLInputElement | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const lastGroupId = useRef<number | null>(null);

  const model = useMemo(() => (state ? buildModel(state) : null), [state]);
  const readOnly = state?.mode !== 'admin';
  const publicStatus = useMemo(() => {
    if (!state) return new Map();
    const isPublic = new Set(state.repos.filter((r) => !r.private).map((r) => r.id));
    return publicStatuses(state.groups, state.memberships, (id) => isPublic.has(id));
  }, [state]);
  const group = model && route.kind === 'group' ? model.findByPath(route.slugs) ?? null : null;
  const currentGroupId = group?.id ?? null;

  // ------------------------------------------------------------ data

  const reload = useCallback(async () => {
    try {
      setState(await api.state());
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const onHash = () => {
      setRoute(parseHash());
      setSelection(new Set());
      setNavOpen(false);
    };
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);

  // If the current group was renamed or moved, its URL changed: follow it.
  useEffect(() => {
    if (!model || route.kind !== 'group') return;
    if (group) {
      lastGroupId.current = group.id;
      return;
    }
    const id = lastGroupId.current;
    if (id !== null && model.groupById.has(id)) location.replace(model.hrefOf(id));
  }, [model, route, group]);

  // Page title, e.g. "Infra · kramerc’s repos" or "Admin · kramerc’s repos".
  useEffect(() => {
    if (!state) return;
    const site = siteTitle(state.user);
    const page = group?.name ?? (route.kind === 'ungrouped' ? (readOnly ? 'Other' : 'Ungrouped') : null);
    document.title = [page, readOnly ? null : 'Admin', site].filter(Boolean).join(' · ');
  }, [state, group, route, readOnly]);

  useEffect(() => {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsed]));
  }, [collapsed]);

  const { sort, includeSubgroups, hideArchived } = options;
  useEffect(() => {
    localStorage.setItem(LIST_OPTIONS_KEY, JSON.stringify({ sort, includeSubgroups, hideArchived }));
  }, [sort, includeSubgroups, hideArchived]);

  const showToast = (t: Toast) => {
    clearTimeout(toastTimer.current);
    setToast(t);
    toastTimer.current = window.setTimeout(() => setToast(null), t.error ? 8000 : 6000);
  };

  /** Run a change, refresh, and offer undo. */
  const run = async <T,>(fn: () => Promise<T>, message?: (r: T) => string | null): Promise<T | undefined> => {
    try {
      const result = await fn();
      await reload();
      const text = message?.(result);
      if (text) showToast({ text, undo: true });
      return result;
    } catch (e) {
      showToast({ text: (e as Error).message, error: true });
      await reload();
      return undefined;
    }
  };

  /** The toast for a repo change; `count` is how many repos the server actually changed. */
  const describe = (a: RepoAction, count: number) => {
    const n = plural(count, 'repo');
    const name = (id: number) => `“${model?.groupById.get(id)?.name ?? 'group'}”`;
    if (a.action === 'add') return `Added ${n} to ${name(a.groupId)}`;
    if (a.action === 'move') return `Moved ${n} to ${name(a.groupId)}`;
    return `Removed ${n} from ${name(a.fromGroupId)}`;
  };

  const actions: Actions = {
    createGroup: async (name, parentId) => (await run(() => api.createGroup(name, parentId), () => `Created “${name}”`))?.id,
    updateGroup: async (id, patch) => {
      await run(() => api.updateGroup(id, patch), () => 'Saved');
    },
    moveGroup: async (id, parentId, beforeId) => {
      const g = model?.groupById.get(id);
      await run(() => api.moveGroup(id, parentId, beforeId), () => `Moved “${g?.name}”`);
    },
    deleteGroup: async (id) => {
      const g = model?.groupById.get(id);
      await run(
        async () => {
          const result = await api.deleteGroup(id);
          // Leave the deleted group's page only once the server has deleted it, so a
          // failed delete stays where it was. The route is read again here because the
          // user may have moved on while the delete was pending.
          // The delete button is only on a loaded group's page, so model and g are set.
          const now = parseHash();
          const open = now.kind === 'group' ? model!.findByPath(now.slugs) : undefined;
          if (open && model!.isWithin(open.id, id)) {
            lastGroupId.current = null;
            location.hash = g!.parentId === null ? '#/' : model!.hrefOf(g!.parentId);
          }
          return result;
        },
        () => `Deleted “${g?.name}”`,
      );
    },
    repos: async (a) => {
      await run(() => api.repos(a), (r) => (r.changed ? describe(a, r.count) : null));
      setSelection(new Set());
    },
    undo: async () => {
      setToast(null);
      try {
        const r = await api.undo();
        await reload();
        showToast({ text: `Undid: ${r.label}` });
      } catch (e) {
        showToast({ text: (e as Error).message, error: true });
      }
    },
    openPalette: (mode) => setPalette(mode),
    sync: async () => {
      setSyncing(true);
      try {
        const r = await api.sync();
        await reload();
        const gone = r.goneCount ? `, ${plural(r.goneCount, 'repo')} no longer on GitHub` : '';
        showToast(
          r.ok
            ? { text: `Synced ${plural(r.repoCount, 'repo')} from ${r.accounts.join(', ')}${gone}` }
            : { text: `Sync had problems: ${r.error}`, error: true },
        );
      } catch (e) {
        showToast({ text: (e as Error).message, error: true });
      } finally {
        setSyncing(false);
      }
    },
    setAccount: async (login, status) => {
      try {
        await api.setAccount(login, status);
      } catch (e) {
        showToast({ text: (e as Error).message, error: true });
        return;
      }
      // Sync right away either way: to fetch an included account's repos, or to
      // hide an ignored one's.
      await actions.sync();
    },
  };

  // ------------------------------------------------------------ visible repos

  const repos = useMemo(() => {
    if (!model) return [];
    let list =
      route.kind === 'ungrouped'
        ? model.ungrouped
        : group
          ? [...(options.includeSubgroups ? model.allRepos(group.id) : model.directRepos(group.id))].map((id) => model.repoById.get(id)!)
          : route.kind === 'all'
            ? model.state.repos
            : [];
    if (options.hideArchived) list = list.filter((r) => !r.archived);
    if (options.owner) list = list.filter((r) => r.owner === options.owner);
    const words = options.filter.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      list = list.filter((r) => {
        const hay = [r.fullName, r.description ?? '', r.language ?? '', ...r.topics].join(' ').toLowerCase();
        return words.every((w) => hay.includes(w));
      });
    }
    const sorted = [...list];
    if (options.sort === 'name') sorted.sort((a, b) => a.fullName.localeCompare(b.fullName));
    if (options.sort === 'stars') sorted.sort((a, b) => b.stars - a.stars || a.fullName.localeCompare(b.fullName));
    if (options.sort === 'updated') sorted.sort((a, b) => (b.pushedAt ?? '').localeCompare(a.pushedAt ?? ''));
    return sorted;
  }, [model, route, group, options]);

  // ------------------------------------------------------------ keyboard

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'k') {
        e.preventDefault();
        setPalette((p) => (p ? null : 'go'));
        return;
      }
      if (navOpen && e.key === 'Escape') {
        setNavOpen(false);
        return;
      }
      if (palette || isTyping(e.target)) return;
      if (readOnly) {
        if (!mod && e.key === '/') {
          e.preventDefault();
          filterRef.current?.focus();
        }
        return;
      }
      if (mod && key === 'z' && !e.shiftKey) {
        e.preventDefault();
        void actions.undo();
      } else if (mod && key === 'a') {
        e.preventDefault();
        setSelection(new Set(repos.map((r) => r.id)));
      } else if (e.key === 'Escape') {
        setSelection(new Set());
      } else if (!mod && key === 'm' && selection.size) {
        setPalette(currentGroupId !== null ? 'move' : 'add');
      } else if (!mod && key === 'a' && selection.size) {
        setPalette('add');
      } else if (!mod && e.key === '/') {
        e.preventDefault();
        filterRef.current?.focus();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  // ------------------------------------------------------------ render

  if (!model) {
    return (
      <div class="loading">
        {loadError ? (
          <>
            <p>Couldn’t load your groups: {loadError}</p>
            <button class="btn" onClick={() => void reload()}>
              Try again
            </button>
          </>
        ) : (
          <p class="muted">Loading…</p>
        )}
      </div>
    );
  }

  // ------------------------------------------------------------ drag and drop

  // Below the loading screen's return, so these only exist once the model has loaded.

  const canDrop = (p: DragPayload, t: DropTarget): boolean => {
    if (p.type === 'repos') {
      if (t.kind === 'group') return p.fromGroupId !== t.id;
      if (t.kind === 'ungrouped') return p.fromGroupId !== null;
      return false;
    }
    if (t.kind === 'ungrouped') return false;
    if (t.kind === 'root') return true;
    return !model.isWithin(t.id, p.id);
  };

  const posFor = (e: DragEvent, p: DragPayload, allowReorder: boolean): DropPos => {
    if (!allowReorder || p.type !== 'group') return 'into';
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    return y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'into';
  };

  const copying = (e: DragEvent) => e.ctrlKey || e.altKey || e.metaKey;

  /** Only called for drops that canDrop allows. */
  const drop = (p: DragPayload, t: DropTarget, pos: DropPos, copy: boolean) => {
    if (p.type === 'repos') {
      if (t.kind === 'group') {
        void actions.repos(
          p.fromGroupId !== null && !copy
            ? { action: 'move', repoIds: p.ids, fromGroupId: p.fromGroupId, groupId: t.id }
            : { action: 'add', repoIds: p.ids, groupId: t.id },
        );
      } else {
        // Ungrouped: canDrop allows it only for repos dragged out of a group.
        void actions.repos({ action: 'remove', repoIds: p.ids, fromGroupId: p.fromGroupId! });
      }
      return;
    }
    // The root: canDrop never lets a group onto Ungrouped.
    if (t.kind !== 'group') return void actions.moveGroup(p.id, null, null);
    if (pos === 'into') return void actions.moveGroup(p.id, t.id, null);
    const target = model.groupById.get(t.id)!;
    const siblings = model.children(target.parentId).filter((g) => g.id !== p.id);
    const i = siblings.findIndex((g) => g.id === t.id);
    const beforeId = pos === 'before' ? t.id : siblings[i + 1]?.id ?? null;
    void actions.moveGroup(p.id, target.parentId, beforeId);
  };

  const beginDrag = (e: DragEvent, payload: DragPayload) => {
    e.stopPropagation();
    dragRef.current = payload;
    setDragging(payload);
    const dt = e.dataTransfer!;
    dt.effectAllowed = 'copyMove';
    if (payload.type === 'repos') {
      dt.setData('text/plain', payload.ids.map((id) => model.repoById.get(id)?.fullName).join('\n'));
      if (payload.ids.length > 1) {
        const ghost = document.createElement('div');
        ghost.className = 'drag-ghost';
        ghost.textContent = plural(payload.ids.length, 'repo');
        document.body.appendChild(ghost);
        dt.setDragImage(ghost, 12, 12);
        setTimeout(() => ghost.remove());
      }
    } else {
      dt.setData('text/plain', model.pathLabel(payload.id));
    }
  };

  const endDrag = () => {
    dragRef.current = null;
    setDragging(null);
    setDropHint(null);
  };

  const noDrop = { onDragOver() {}, onDragLeave() {}, onDrop() {} };
  const dropProps: AppContext['dropProps'] = (target, allowReorder = false) => {
    if (readOnly) return noDrop;
    const key = dropKey(target);
    return {
      onDragOver: (e) => {
        const p = dragRef.current;
        if (!p || !canDrop(p, target)) return;
        const pos = posFor(e, p, allowReorder);
        e.preventDefault();
        e.stopPropagation();
        const move = (p.type === 'repos' && p.fromGroupId !== null && !copying(e)) || p.type === 'group' || target.kind === 'ungrouped';
        e.dataTransfer!.dropEffect = move ? 'move' : 'copy';
        setDropHint((h) => (h?.key === key && h.pos === pos ? h : { key, pos }));
      },
      onDragLeave: (e) => {
        const to = e.relatedTarget as Node | null;
        if (to && (e.currentTarget as Node).contains(to)) return;
        setDropHint((h) => (h?.key === key ? null : h));
      },
      onDrop: (e) => {
        const p = dragRef.current;
        if (!p || !canDrop(p, target)) return;
        e.preventDefault();
        e.stopPropagation();
        const pos = posFor(e, p, allowReorder);
        endDrag();
        drop(p, target, pos, copying(e));
      },
    };
  };

  const ctx: AppContext = {
    model,
    route,
    currentGroupId,
    collapsed,
    toggleCollapsed: (id) =>
      setCollapsed((c) => {
        const next = new Set(c);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    dragging,
    beginDrag,
    endDrag,
    dropHint,
    dropProps,
    actions,
    syncing,
    readOnly,
    publicStatus,
  };

  return (
    <AppCtx.Provider value={ctx}>
      <div class={`app ${dragging ? 'is-dragging' : ''} ${navOpen ? 'nav-open' : ''}`}>
        <header class="topbar">
          <button
            class="menu-btn"
            aria-label="Show groups"
            aria-expanded={navOpen}
            aria-controls="sidebar"
            onClick={() => setNavOpen(true)}
          >
            <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
              <path d="M2 4h12M2 8h12M2 12h12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            </svg>
          </button>
          <span class="topbar-title">{siteTitle(model.state.user)}</span>
        </header>
        <Sidebar onClose={() => setNavOpen(false)} />
        <div class="nav-backdrop" aria-hidden="true" onClick={() => setNavOpen(false)} />
        <MainView
          group={group}
          repos={repos}
          options={options}
          setOptions={(o) => setOptionsState((prev) => ({ ...prev, ...o }))}
          selection={selection}
          setSelection={setSelection}
          filterRef={filterRef}
        />
      </div>

      {toast && (
        <div class={`toast ${toast.error ? 'error' : ''}`} role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button class="link" onClick={() => void actions.undo()}>
              Undo
            </button>
          )}
          <button class="link dismiss" aria-label="Dismiss" onClick={() => setToast(null)}>
            ✕
          </button>
        </div>
      )}

      {palette && (
        <Palette
          mode={palette}
          selection={[...selection]}
          onClose={() => setPalette(null)}
          onDone={() => setPalette(null)}
        />
      )}
    </AppCtx.Provider>
  );
}
