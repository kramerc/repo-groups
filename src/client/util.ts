export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The site's name, after your personal account: "kramerc’s repos". */
export const siteTitle = (user: string | null) => (user ? `${user}’s repos` : 'Repos');

/** "a", "a and b", "a, b and c", or "a, b and 3 others" past three names. */
export function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length > 3) return `${names.slice(0, 2).join(', ')} and ${plural(names.length - 2, 'other')}`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function timeAgo(iso: string | null): string {
  if (!iso) return '';
  const secs = (Date.now() - new Date(iso).getTime()) / 1000;
  const units: [number, string][] = [
    [60 * 60 * 24 * 365, 'year'],
    [60 * 60 * 24 * 30, 'month'],
    [60 * 60 * 24 * 7, 'week'],
    [60 * 60 * 24, 'day'],
    [60 * 60, 'hour'],
    [60, 'minute'],
  ];
  for (const [size, unit] of units) {
    const n = Math.floor(secs / size);
    if (n >= 1) return `${plural(n, unit)} ago`;
  }
  return 'just now';
}

const LANG_COLORS: Record<string, string> = {
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  Python: '#3572a5',
  Go: '#00add8',
  Rust: '#dea584',
  Ruby: '#701516',
  PHP: '#4f5d95',
  Kotlin: '#a97bff',
  Shell: '#89e051',
  HCL: '#844fba',
  YAML: '#cb171e',
  JSON: '#8a8a8a',
  Markdown: '#083fa1',
  Astro: '#ff5a03',
  GDScript: '#355570',
  'C#': '#178600',
  'C++': '#f34b7d',
  C: '#555555',
};

export const langColor = (lang: string) => LANG_COLORS[lang] ?? '#8a8a8a';

export const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && !!el.closest('input, textarea, select, [contenteditable="true"]');
