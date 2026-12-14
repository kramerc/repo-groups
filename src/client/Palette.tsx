import { useMemo, useState } from 'preact/hooks';
import type { PaletteMode } from './ctx';
import { useApp } from './ctx';
import { plural } from './util';

interface Item {
  key: string;
  label: string;
  hint?: string;
  run(): void;
}

interface Props {
  mode: PaletteMode;
  selection: string[];
  onClose(): void;
  onDone(): void;
}

/** Ctrl+K: jump to a group. With repos selected (M / A): move or add them to a group. */
export function Palette({ mode, selection, onClose, onDone }: Props) {
  const { model, currentGroupId, actions } = useApp();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const items = useMemo<Item[]>(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (text: string) => words.every((w) => text.toLowerCase().includes(w));

    const act = (groupId: number) => {
      if (mode === 'move' && currentGroupId !== null) {
        void actions.repos({ action: 'move', repoIds: selection, fromGroupId: currentGroupId, groupId });
      } else {
        void actions.repos({ action: 'add', repoIds: selection, groupId });
      }
      onDone();
    };

    const out: Item[] = [];
    if (mode === 'go') {
      for (const [key, label, href] of [
        ['all', 'All repositories', '#/'],
        ['ungrouped', 'Ungrouped', '#/ungrouped'],
      ] as const) {
        if (matches(label)) out.push({ key, label, run: () => ((location.hash = href), onClose()) });
      }
    }

    // Depth-first so the list reads like the sidebar tree.
    const walk = (parentId: number | null) => {
      for (const g of model.children(parentId)) {
        const path = model.pathLabel(g.id);
        const skip = mode !== 'go' && g.id === currentGroupId;
        if (!skip && matches(path)) {
          out.push({
            key: `g${g.id}`,
            label: path,
            hint: `${model.allRepos(g.id).size}`,
            run: mode === 'go' ? () => ((location.hash = model.hrefOf(g.id)), onClose()) : () => act(g.id),
          });
        }
        walk(g.id);
      }
    };
    walk(null);

    const name = query.trim();
    if (mode !== 'go' && name && !out.some((i) => i.label.toLowerCase() === name.toLowerCase())) {
      out.push({
        key: 'create',
        label: `Create “${name}” as a new top-level group`,
        run: async () => {
          const id = await actions.createGroup(name, null);
          if (id !== undefined) act(id);
        },
      });
    }
    return out;
  }, [query, mode, model, currentGroupId, selection]);

  const clamped = Math.min(active, Math.max(items.length - 1, 0));
  const title =
    mode === 'go'
      ? 'Go to group'
      : `${mode === 'move' && currentGroupId !== null ? 'Move' : 'Add'} ${plural(selection.length, 'repo')} to…`;

  return (
    <div class="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div class="palette" role="dialog" aria-modal="true" aria-label={title}>
        <div class="palette-title">{title}</div>
        <input
          class="palette-input"
          placeholder={mode === 'go' ? 'Type a group name' : 'Type a group name, or a new one to create it'}
          aria-label="Search groups"
          value={query}
          ref={(el) => el?.focus()}
          onInput={(e) => {
            setQuery(e.currentTarget.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((clamped + 1) % Math.max(items.length, 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((clamped - 1 + items.length) % Math.max(items.length, 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              items[clamped]?.run();
            } else if (e.key === 'Escape') {
              onClose();
            }
          }}
        />
        <ul class="palette-list" role="listbox">
          {items.map((item, i) => (
            <li
              key={item.key}
              role="option"
              aria-selected={i === clamped}
              class={i === clamped ? 'active' : ''}
              onMouseEnter={() => setActive(i)}
              onClick={() => item.run()}
            >
              <span>{item.label}</span>
              {item.hint && <span class="muted">{item.hint}</span>}
            </li>
          ))}
          {!items.length && <li class="muted">No matching groups</li>}
        </ul>
      </div>
    </div>
  );
}
