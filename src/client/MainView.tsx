import { useRef, useState } from 'preact/hooks';
import type { Group, Repo } from '../shared/types';
import { dropKey, useApp } from './ctx';
import { IconPicker } from './IconPicker';
import { InlineEdit, NewGroupInput } from './InlineEdit';
import { EyeOffIcon, FolderIcon } from './Sidebar';
import { langColor, listNames, plural, timeAgo } from './util';

export const SORT_KEYS = ['updated', 'name', 'stars'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export interface ListOptions {
  filter: string;
  /** Only repos from this account; '' for all of them. */
  owner: string;
  sort: SortKey;
  includeSubgroups: boolean;
  hideArchived: boolean;
}

interface Props {
  group: Group | null;
  repos: Repo[];
  options: ListOptions;
  setOptions(o: Partial<ListOptions>): void;
  selection: Set<string>;
  setSelection(s: Set<string>): void;
  filterRef: { current: HTMLInputElement | null };
}

export function MainView(props: Props) {
  const { route, model, readOnly } = useApp();
  const { group } = props;

  if (route.kind === 'group' && !group) {
    return (
      <main class="main">
        <div class="empty">
          <h1>Group not found</h1>
          <p>
            It may have been renamed, moved or deleted. <a href="#/">Back to all repositories</a>
          </p>
        </div>
      </main>
    );
  }

  return (
    <main class="main">
      {group ? (
        <GroupHeader group={group} />
      ) : (
        <header class="page-head">
          <h1>{route.kind === 'ungrouped' ? (readOnly ? 'Other' : 'Ungrouped') : 'All repositories'}</h1>
          <p class="desc">
            {route.kind === 'ungrouped'
              ? readOnly
                ? 'Repos that aren’t in a group.'
                : 'Repos that aren’t in any group yet. Drag them onto a group in the sidebar, or select some and press M.'
              : readOnly
                ? `${plural(model.state.repos.length, 'public repo')}${model.repoOwners.length ? ` by ${listNames(model.repoOwners)}` : ''}, organized into ${plural(model.state.groups.length, 'group')}.`
                : `${plural(model.state.repos.length, 'repo')} across ${plural(model.state.groups.length, 'group')}.`}
          </p>
        </header>
      )}

      {group && (!readOnly || model.children(group.id).length > 0) && <Subgroups group={group} />}

      <Toolbar {...props} />
      <RepoList {...props} />
    </main>
  );
}

function GroupHeader({ group }: { group: Group }) {
  const { model, actions, readOnly } = useApp();
  const direct = model.directRepos(group.id).size;
  const total = model.allRepos(group.id).size;

  if (readOnly) {
    return (
      <header class="page-head">
        <Crumbs group={group} />
        <div class="title-row">
          <h1>
            <span class="static-icon">{group.icon || <FolderIcon />}</span>
            {group.name}
          </h1>
          <div class="title-actions">
            <span class="muted">
              {plural(direct, 'repo')}{total > direct ? `, ${total} including subgroups` : ''}
            </span>
          </div>
        </div>
        {group.description && <p class="desc">{group.description}</p>}
      </header>
    );
  }

  const remove = () => {
    const descendants = model.state.groups.filter((g) => g.id !== group.id && model.isWithin(g.id, group.id)).length;
    const what = descendants ? `“${group.name}” and its ${plural(descendants, 'subgroup')}` : `“${group.name}”`;
    if (confirm(`Delete ${what}?\n\nYour repos aren’t touched; they just leave this group. You can undo this.`)) {
      void actions.deleteGroup(group.id);
    }
  };

  return (
    <header class="page-head">
      <Crumbs group={group} />
      <div class="title-row">
        <h1>
          <IconPicker value={group.icon} label={group.name} onChange={(icon) => void actions.updateGroup(group.id, { icon })} />
          <InlineEdit value={group.name} placeholder="Name" label="group name" onSave={(name) => void actions.updateGroup(group.id, { name })} />
        </h1>
        <div class="title-actions">
          <span class="muted">
            {plural(direct, 'repo')} here{total > direct ? `, ${total} including subgroups` : ''}
          </span>
          <button class="btn danger-ghost" onClick={remove}>
            Delete group
          </button>
        </div>
      </div>
      <p class="desc">
        <InlineEdit
          value={group.description}
          placeholder="Add a description"
          label="description"
          onSave={(description) => void actions.updateGroup(group.id, { description })}
        />
      </p>
      <PublicVisibility group={group} />
    </header>
  );
}

function Crumbs({ group }: { group: Group }) {
  const { model } = useApp();
  return (
    <ol class="crumbs" aria-label="Breadcrumbs">
      <li>
        <a href="#/">All</a>
      </li>
      {model.chain(group.id).slice(0, -1).map((g) => (
        <li key={g.id}>
          <a href={model.hrefOf(g.id)}>{g.name}</a>
        </li>
      ))}
    </ol>
  );
}

/** Admin only: whether this group shows on the public page, with the switch to hide it. */
function PublicVisibility({ group }: { group: Group }) {
  const { model, actions, publicStatus } = useApp();
  const status = publicStatus.get(group.id);
  const hiddenAncestor = model.chain(group.id).slice(0, -1).reverse().find((g) => g.hidden);

  const text =
    status === 'public'
      ? 'Shown on the public page.'
      : status === 'hidden'
        ? 'Hidden from the public page, along with its subgroups.'
        : status === 'parent-hidden'
          ? `Not on the public page because “${
              // Statuses come from the same groups, so a hidden ancestor is always found.
              /* v8 ignore next -- @preserve */
              hiddenAncestor?.name ?? 'a parent group'
            }” is hidden.`
          : 'Not on the public page yet: it has no public repos. It appears once it does.';

  return (
    <div class={`visibility ${status}`}>
      {status === 'public' ? <GlobeIcon /> : <EyeOffIcon />}
      <span>{text}</span>
      <label class="switch">
        <input
          type="checkbox"
          checked={group.hidden}
          onChange={(e) => void actions.updateGroup(group.id, { hidden: e.currentTarget.checked })}
        />
        Hide from public page
      </label>
    </div>
  );
}

function GlobeIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.4" />
      <path d="M1.8 8h12.4M8 1.8c2 2.2 2 10.2 0 12.4M8 1.8c-2 2.2-2 10.2 0 12.4" fill="none" stroke="currentColor" stroke-width="1.2" />
    </svg>
  );
}

function Subgroups({ group }: { group: Group }) {
  const { model, actions, dropProps, dropHint, beginDrag, endDrag, readOnly } = useApp();
  const [adding, setAdding] = useState(false);
  const subs = model.children(group.id);

  return (
    <section class="subgroups" aria-label="Subgroups">
      <div class="section-title">
        <h2>Subgroups</h2>
        {!readOnly && (
          <button class="btn" onClick={() => setAdding(true)}>
            New subgroup
          </button>
        )}
      </div>
      <div class="cards">
        {subs.map((g) => {
          const key = dropKey({ kind: 'group', id: g.id });
          return (
            <a
              key={g.id}
              class={`card ${dropHint?.key === key ? 'drop-into' : ''}`}
              href={model.hrefOf(g.id)}
              draggable={!readOnly}
              onDragStart={(e) => beginDrag(e, { type: 'group', id: g.id })}
              onDragEnd={endDrag}
              {...dropProps({ kind: 'group', id: g.id })}
            >
              <span class="card-icon">{g.icon || <FolderIcon />}</span>
              <span class="card-body">
                <strong>{g.name}</strong>
                <span class="muted">
                  {plural(model.allRepos(g.id).size, 'repo')}
                  {model.children(g.id).length ? ` · ${plural(model.children(g.id).length, 'subgroup')}` : ''}
                </span>
              </span>
            </a>
          );
        })}
        {adding && (
          <div class="card card-new">
            <NewGroupInput
              placeholder={`New group in ${group.name}`}
              onCreate={(name) => {
                setAdding(false);
                void actions.createGroup(name, group.id);
              }}
              onCancel={() => setAdding(false)}
            />
          </div>
        )}
        {!subs.length && !adding && <p class="muted small">No subgroups.</p>}
      </div>
    </section>
  );
}

function Toolbar({ group, repos, options, setOptions, selection, setSelection, filterRef }: Props) {
  const { actions, model, readOnly } = useApp();
  const n = selection.size;
  const undoable = model.state.undoable;

  return (
    <div class={`toolbar ${n ? 'has-selection' : ''}`}>
      {n ? (
        <>
          <strong>{n} selected</strong>
          {group ? (
            <>
              <button class="btn primary" onClick={() => actions.openPalette('move')}>
                Move to… <kbd>M</kbd>
              </button>
              <button class="btn" onClick={() => actions.openPalette('add')}>
                Also add to… <kbd>A</kbd>
              </button>
              <button
                class="btn"
                onClick={() => {
                  void actions.repos({ action: 'remove', repoIds: [...selection], fromGroupId: group.id });
                  setSelection(new Set());
                }}
              >
                Remove from this group
              </button>
            </>
          ) : (
            <button class="btn primary" onClick={() => actions.openPalette('add')}>
              Add to group… <kbd>M</kbd>
            </button>
          )}
          <button class="btn ghost" onClick={() => setSelection(new Set())}>
            Clear <kbd>Esc</kbd>
          </button>
          <span class="muted small push">Or drag the selection onto a group</span>
        </>
      ) : (
        <>
          <input
            ref={filterRef}
            class="filter"
            type="search"
            placeholder="Filter by name, topic, language…  ( / )"
            aria-label="Filter repos"
            value={options.filter}
            onInput={(e) => setOptions({ filter: e.currentTarget.value })}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setOptions({ filter: '' });
                e.currentTarget.blur();
              }
            }}
          />
          <select aria-label="Sort" value={options.sort} onChange={(e) => setOptions({ sort: e.currentTarget.value as SortKey })}>
            <option value="updated">Recently updated</option>
            <option value="name">Name</option>
            <option value="stars">Stars</option>
          </select>
          {(model.repoOwners.length > 1 || options.owner) && (
            <select aria-label="Owner" value={options.owner} onChange={(e) => setOptions({ owner: e.currentTarget.value })}>
              <option value="">All owners</option>
              {model.repoOwners.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          )}
          {group && (
            <label class="check">
              <input
                type="checkbox"
                checked={options.includeSubgroups}
                onChange={(e) => setOptions({ includeSubgroups: e.currentTarget.checked })}
              />
              Include subgroups
            </label>
          )}
          <label class="check">
            <input type="checkbox" checked={options.hideArchived} onChange={(e) => setOptions({ hideArchived: e.currentTarget.checked })} />
            Hide archived
          </label>
          <span class="muted small push">{plural(repos.length, 'repo')}</span>
        </>
      )}
      {!readOnly && (
        <button
          class="btn ghost small"
          disabled={!undoable}
          title={undoable ? `Undo: ${undoable.label} (Ctrl+Z)` : 'Nothing to undo'}
          onClick={() => void actions.undo()}
        >
          ↶ Undo
        </button>
      )}
    </div>
  );
}

function RepoList({ group, repos, selection, setSelection }: Props) {
  const { model, beginDrag, endDrag, readOnly } = useApp();
  const last = useRef<number | null>(null);
  // With repos from one account only, "owner/" on every row is just noise.
  const showOwner = model.repoOwners.length > 1;

  if (!repos.length) {
    const msg = !group ? 'Nothing matches.' : readOnly ? 'No repos directly in this group.' : 'No repos here yet. Drag some in from another view.';
    return <p class="empty-list muted">{msg}</p>;
  }

  const toggle = (index: number, e: MouseEvent) => {
    const id = repos[index].id;
    const next = new Set(selection);
    if (e.shiftKey && last.current !== null) {
      const [a, b] = [Math.min(last.current, index), Math.max(last.current, index)];
      for (let i = a; i <= b; i++) next.add(repos[i].id);
    } else if (next.has(id)) next.delete(id);
    else next.add(id);
    last.current = index;
    setSelection(next);
  };

  return (
    <ul class="repos" aria-label="Repositories">
      {repos.map((r, i) => {
        const selected = selection.has(r.id);
        const others = model.groupsOf(r.id).filter((g) => g !== group?.id);
        return (
          <li
            key={r.id}
            class={`repo ${selected ? 'selected' : ''} ${r.archived ? 'archived' : ''} ${readOnly ? 'read-only' : ''}`}
            draggable={!readOnly}
            onDragStart={(e) => {
              const ids = selected ? [...selection] : [r.id];
              beginDrag(e, { type: 'repos', ids, fromGroupId: group?.id ?? null });
            }}
            onDragEnd={endDrag}
            onClick={(e) => {
              if (readOnly || (e.target as HTMLElement).closest('a, button, input')) return;
              toggle(i, e);
            }}
          >
            {!readOnly && (
              <input
                type="checkbox"
                aria-label={`Select ${r.fullName}`}
                checked={selected}
                onClick={(e) => toggle(i, e)}
              />
            )}
            <div class="repo-main">
              <div class="repo-title">
                <a href={r.url} target="_blank" rel="noreferrer noopener">
                  {showOwner && <span class="owner">{r.owner}/</span>}
                  <strong>{r.name}</strong>
                </a>
                {r.private && <span class="badge">Private</span>}
                {r.archived && <span class="badge warn">Archived</span>}
                {r.fork && <span class="badge">Fork</span>}
              </div>
              {r.description && <div class="repo-desc">{r.description}</div>}
              <div class="repo-meta">
                {r.language && (
                  <span>
                    <span class="lang-dot" style={{ background: langColor(r.language) }} />
                    {r.language}
                  </span>
                )}
                {r.stars > 0 && <span>★ {r.stars.toLocaleString()}</span>}
                {r.pushedAt && <span>Updated {timeAgo(r.pushedAt)}</span>}
                {r.topics.map((t) => (
                  <span key={t} class="topic">
                    {t}
                  </span>
                ))}
              </div>
            </div>
            {others.length > 0 && (
              <div class="repo-groups" aria-label="Also in">
                {others.map((g) => (
                  <a key={g} class="chip" href={model.hrefOf(g)} title={model.pathLabel(g)}>
                    {model.groupById.get(g)?.name}
                  </a>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
