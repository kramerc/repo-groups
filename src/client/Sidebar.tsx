import { useState } from 'preact/hooks';
import type { Group } from '../shared/types';
import { dropKey, useApp } from './ctx';
import { NewGroupInput } from './InlineEdit';
import { plural, siteTitle, timeAgo } from './util';

export function Sidebar({ onClose }: { onClose: () => void }) {
  const { model, route, dropProps, dropHint, dragging, actions, readOnly } = useApp();
  const [adding, setAdding] = useState(false);
  const top = model.children(null);
  // Set by vite.config.ts when building; empty in development.
  const version: string | undefined = import.meta.env.VITE_COMMIT;

  return (
    <nav
      id="sidebar"
      class="sidebar"
      aria-label="Groups"
      onClick={(e) => {
        // On mobile the sidebar is a drawer: close it once a link is followed
        // (clicking the current page's link fires no hashchange).
        if ((e.target as HTMLElement).closest('a[href^="#"]')) onClose();
      }}
    >
      <div class="brand">
        <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
          <path fill="currentColor" d="M1 3.5A1.5 1.5 0 0 1 2.5 2h3.6l1.5 1.5h5.9A1.5 1.5 0 0 1 15 5v7.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 1 12.5z" />
        </svg>
        <span class="brand-name">{siteTitle(model.state.user)}</span>
        {!readOnly && (
          <a class="brand-link" href="/" target="_blank" rel="noopener" title="Open the public page in a new tab">
            Public page ↗
          </a>
        )}
        <button class="icon-btn nav-close" aria-label="Close groups" onClick={onClose}>
          ✕
        </button>
      </div>

      <ul class="nav-list">
        <li>
          <a class={`node ${route.kind === 'all' ? 'active' : ''}`} href="#/">
            <span class="node-icon">≡</span>
            <span class="label">All repositories</span>
            <span class="count">{model.state.repos.length}</span>
          </a>
        </li>
        {(!readOnly || model.ungrouped.length > 0) && (
          <li>
            <a
              class={`node ${route.kind === 'ungrouped' ? 'active' : ''} ${dropHint?.key === 'ungrouped' ? 'drop-into' : ''}`}
              href="#/ungrouped"
              title={readOnly ? undefined : 'Drop repos here to take them out of the group you dragged them from'}
              {...dropProps({ kind: 'ungrouped' })}
            >
              <span class="node-icon">◌</span>
              <span class="label">{readOnly ? 'Other' : 'Ungrouped'}</span>
              <span class="count">{model.ungrouped.length}</span>
            </a>
          </li>
        )}
      </ul>

      <div
        class={`section-head ${dropHint?.key === 'root' ? 'drop-into' : ''}`}
        {...dropProps({ kind: 'root' })}
      >
        <span>Groups</span>
        {!readOnly && (
          <button class="icon-btn" title="New top-level group" aria-label="New top-level group" onClick={() => setAdding(true)}>
            +
          </button>
        )}
      </div>

      <ul class="tree" role="tree">
        {top.map((g) => (
          <TreeNode key={g.id} group={g} depth={0} />
        ))}
        {adding && (
          <li class="tree-new">
            <NewGroupInput
              placeholder="Group name"
              onCreate={(name) => {
                setAdding(false);
                void actions.createGroup(name, null);
              }}
              onCancel={() => setAdding(false)}
            />
          </li>
        )}
      </ul>

      {dragging?.type === 'group' && (
        <div class={`root-drop ${dropHint?.key === 'root' ? 'drop-into' : ''}`} {...dropProps({ kind: 'root' })}>
          Drop here to make it a top-level group
        </div>
      )}
      {!top.length && !adding && <p class="hint">{readOnly ? 'No groups yet.' : 'No groups yet. Press + to make one.'}</p>}

      <div class="sidebar-foot">
        {readOnly ? <PublicFooter /> : <SyncStatusBox />}
        <div>
          <kbd>Ctrl</kbd> <kbd>K</kbd> jump to a group
        </div>
        {version && (
          <div>
            Version <code>{version}</code>
          </div>
        )}
      </div>
    </nav>
  );
}

function PublicFooter() {
  const { model } = useApp();
  const at = model.state.sync.last?.at ?? null;
  return (
    <div class="public-foot">
      {model.state.owners.map((o) => (
        <a key={o} href={`https://github.com/${encodeURIComponent(o)}`} target="_blank" rel="noopener noreferrer">
          github.com/{o}
        </a>
      ))}
      <div class="public-foot-row">
        {at ? <span>Updated {timeAgo(at)}</span> : <span />}
        {/* The admin page is protected by Cloudflare Access; this link just saves typing /admin. */}
        <a class="admin-link" href={`/admin${location.hash}`} title="Admin" aria-label="Admin">
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
            <rect x="3" y="7" width="10" height="7" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4" />
            <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" stroke-width="1.4" />
          </svg>
        </a>
      </div>
    </div>
  );
}

function SyncStatusBox() {
  const { model, actions, syncing } = useApp();
  const { configured, last } = model.state.sync;

  if (!configured) {
    return (
      <div class="sync-box">
        <strong>GitHub not connected</strong>
        <span>Showing sample data. Run <code>npm run setup:github</code> to connect (see the README).</span>
      </div>
    );
  }

  return (
    <div class={`sync-box ${last && !last.ok ? 'warn' : ''}`}>
      <div class="sync-row">
        <span>
          {syncing
            ? 'Syncing with GitHub…'
            : last
              ? <>Synced {timeAgo(last.at)}</>
              : 'Not synced yet'}
        </span>
        <button class="btn small" disabled={syncing} onClick={() => void actions.sync()}>
          {syncing ? '…' : 'Sync now'}
        </button>
      </div>
      {last && !syncing && (
        <span class="muted" title={last.error ?? undefined}>
          {last.ok ? `${plural(last.repoCount, 'repo')} from ${last.accounts.join(', ')}` : `Problem: ${last.error}`}
        </span>
      )}
      {model.state.accounts
        .filter((a) => a.status === 'pending')
        .map((a) => (
          <div key={a.login} class="sync-pending" role="group" aria-label={`Installed on ${a.login}`}>
            <span>
              Installed on <strong>{a.login}</strong>
              {a.type === 'Organization' ? ' (org)' : ''}. Include its repos?
            </span>
            <span class="sync-pending-actions">
              <button class="btn small" disabled={syncing} onClick={() => void actions.setAccount(a.login, 'included')}>
                Include
              </button>
              <button class="btn small ghost" disabled={syncing} onClick={() => void actions.setAccount(a.login, 'ignored')}>
                Ignore
              </button>
            </span>
          </div>
        ))}
    </div>
  );
}

function TreeNode({ group, depth }: { group: Group; depth: number }) {
  const { model, currentGroupId, collapsed, toggleCollapsed, dropProps, dropHint, beginDrag, endDrag, readOnly, publicStatus } = useApp();
  const kids = model.children(group.id);
  const status = readOnly ? 'public' : publicStatus.get(group.id);
  const open = !collapsed.has(group.id);
  const key = dropKey({ kind: 'group', id: group.id });
  const hint = dropHint?.key === key ? dropHint.pos : null;

  return (
    <li role="treeitem" aria-expanded={kids.length ? open : undefined}>
      <a
        class={`node ${currentGroupId === group.id ? 'active' : ''} ${hint ? `drop-${hint}` : ''}`}
        href={model.hrefOf(group.id)}
        style={{ paddingLeft: `${6 + depth * 16}px` }}
        draggable={!readOnly}
        onDragStart={(e) => beginDrag(e, { type: 'group', id: group.id })}
        onDragEnd={endDrag}
        {...dropProps({ kind: 'group', id: group.id }, true)}
      >
        <button
          class={`caret ${open ? 'open' : ''}`}
          style={{ visibility: kids.length ? 'visible' : 'hidden' }}
          aria-label={open ? `Collapse ${group.name}` : `Expand ${group.name}`}
          tabIndex={-1}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            toggleCollapsed(group.id);
          }}
        >
          ▸
        </button>
        <span class="node-icon">{group.icon || <FolderIcon />}</span>
        <span class={`label ${status !== 'public' ? 'not-public' : ''}`}>{group.name}</span>
        {status === 'hidden' && (
          <span class="vis-icon" title="Hidden from the public page" aria-label="Hidden from the public page">
            <EyeOffIcon />
          </span>
        )}
        <span class="count">{model.allRepos(group.id).size}</span>
      </a>
      {kids.length > 0 && open && (
        <ul role="group">
          {kids.map((k) => (
            <TreeNode key={k.id} group={k} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function EyeOffIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
      <path
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        d="M2 2l12 12M6.6 3.8A6.8 6.8 0 0 1 8 3.6c3.4 0 5.6 3 6.2 4.4-.3.7-1 1.8-2 2.7M10 11.8a6 6 0 0 1-2 .6C4.6 12.4 2.4 9.4 1.8 8c.4-.9 1.2-2.1 2.4-3.1M6.6 6.6a2 2 0 0 0 2.8 2.8"
      />
    </svg>
  );
}

export function FolderIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" class="folder">
      <path fill="currentColor" d="M1 3.5A1.5 1.5 0 0 1 2.5 2h3.6l1.5 1.5h5.9A1.5 1.5 0 0 1 15 5v7.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 1 12.5z" />
    </svg>
  );
}
