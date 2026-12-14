import { useRef, useState } from 'preact/hooks';

interface Props {
  value: string | null;
  placeholder: string;
  onSave(value: string): void;
  class?: string;
  inputClass?: string;
  maxLength?: number;
  label: string;
}

/** Text that turns into an input when clicked. Enter or leaving the field saves; Escape cancels. */
export function InlineEdit({ value, placeholder, onSave, class: cls = '', inputClass = '', maxLength, label }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const done = useRef(false);

  const start = () => {
    setDraft(value ?? '');
    done.current = false;
    setEditing(true);
  };
  // Read the input element itself: state may not have re-rendered yet when
  // Enter follows the last keystroke immediately.
  const finish = (save: boolean, input: HTMLInputElement) => {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    const text = input.value;
    if (save && text.trim() !== (value ?? '').trim()) onSave(text);
  };

  if (!editing) {
    return (
      <span
        class={`editable ${cls}`}
        role="button"
        tabIndex={0}
        title={`Click to edit ${label}`}
        aria-label={`Edit ${label}`}
        onClick={start}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            start();
          }
        }}
      >
        {value || <span class="placeholder">{placeholder}</span>}
      </span>
    );
  }

  return (
    <input
      class={`inline-input ${inputClass}`}
      aria-label={label}
      value={draft}
      maxLength={maxLength}
      placeholder={placeholder}
      ref={(el) => el?.focus()}
      onInput={(e) => setDraft(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(true, e.currentTarget);
        if (e.key === 'Escape') finish(false, e.currentTarget);
      }}
      onBlur={(e) => finish(true, e.currentTarget)}
    />
  );
}

/** A one-shot input for naming a new group. */
export function NewGroupInput({ onCreate, onCancel, placeholder }: { onCreate(name: string): void; onCancel(): void; placeholder: string }) {
  const [name, setName] = useState('');
  const done = useRef(false);
  const finish = (create: boolean, input: HTMLInputElement) => {
    if (done.current) return;
    done.current = true;
    const text = input.value.trim();
    if (create && text) onCreate(text);
    else onCancel();
  };
  return (
    <input
      class="inline-input new-group-input"
      aria-label="New group name"
      placeholder={placeholder}
      value={name}
      ref={(el) => el?.focus()}
      onInput={(e) => setName(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(true, e.currentTarget);
        if (e.key === 'Escape') finish(false, e.currentTarget);
      }}
      onBlur={(e) => finish(true, e.currentTarget)}
    />
  );
}
