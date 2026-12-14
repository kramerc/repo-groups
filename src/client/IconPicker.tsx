import { useEffect, useRef, useState } from 'preact/hooks';
import { FolderIcon } from './Sidebar';

const EMOJI = [
  '💼', '🏢', '👥', '🏠', '🌍', '🌐', '🚀', '⭐',
  '🛠️', '🧰', '⚙️', '🔧', '🔌', '🧩', '📦', '🗂️',
  '🖥️', '📱', '☁️', '🐳', '🗄️', '🛰️', '📡', '🔒',
  '🤖', '🧠', '🧪', '🐛', '📊', '💰', '🎓', '📚',
  '📝', '🎨', '🎮', '🎲', '🎵', '🎬', '📷', '💡',
  '🔥', '🌱', '🧹', '🏷️', '🎯', '🧭', '❤️', '🍕',
];

interface Props {
  value: string | null;
  label: string;
  onChange(icon: string | null): void;
}

/** The group's icon as a button; clicking opens a grid of emoji to choose from. */
export function IconPicker({ value, label, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        button.current?.focus();
      }
    };
    addEventListener('mousedown', onDown);
    addEventListener('keydown', onKey, true);
    return () => {
      removeEventListener('mousedown', onDown);
      removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const choose = (icon: string | null) => {
    setOpen(false);
    button.current?.focus();
    if (icon !== value) onChange(icon);
  };

  return (
    <span class="icon-picker" ref={wrap}>
      <button
        ref={button}
        class={`icon-button ${value ? '' : 'is-default'}`}
        title="Change icon"
        aria-label={`Change icon for ${label}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {value || <FolderIcon />}
      </button>

      {open && (
        <div class="icon-popover" role="dialog" aria-label="Choose an icon">
          <div class="emoji-grid">
            {EMOJI.map((e) => (
              <button
                key={e}
                class={`emoji ${e === value ? 'current' : ''}`}
                aria-label={`Use ${e}`}
                aria-pressed={e === value}
                onClick={() => choose(e)}
              >
                {e}
              </button>
            ))}
          </div>
          <div class="icon-popover-foot">
            <input
              class="emoji-input"
              placeholder="Or paste any emoji"
              aria-label="Custom emoji"
              maxLength={8}
              onKeyDown={(e) => {
                const text = e.currentTarget.value.trim();
                if (e.key === 'Enter' && text) choose(text);
              }}
            />
            {value && (
              <button class="btn ghost small" onClick={() => choose(null)}>
                Use folder
              </button>
            )}
          </div>
        </div>
      )}
    </span>
  );
}
