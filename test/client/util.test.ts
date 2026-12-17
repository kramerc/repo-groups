import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isTyping, langColor, plural, timeAgo } from '../../src/client/util';

describe('plural', () => {
  it('adds an s except for one', () => {
    expect(plural(0, 'repo')).toBe('0 repos');
    expect(plural(1, 'repo')).toBe('1 repo');
    expect(plural(2, 'repo')).toBe('2 repos');
  });
});

describe('timeAgo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('is empty for no date', () => {
    expect(timeAgo(null)).toBe('');
  });

  it.each([
    ['2026-12-16T11:59:30Z', 'just now'],
    ['2026-12-16T11:59:00Z', '1 minute ago'],
    ['2026-12-16T09:00:00Z', '3 hours ago'],
    ['2026-12-15T12:00:00Z', '1 day ago'],
    ['2026-12-02T12:00:00Z', '2 weeks ago'],
    ['2026-10-01T12:00:00Z', '2 months ago'],
    ['2024-12-01T12:00:00Z', '2 years ago'],
  ])('%s is %s', (iso, expected) => {
    expect(timeAgo(iso)).toBe(expected);
  });

  it('says just now for a date in the future', () => {
    expect(timeAgo('2026-12-17T12:00:00Z')).toBe('just now');
  });
});

describe('langColor', () => {
  it('knows common languages and falls back to grey', () => {
    expect(langColor('TypeScript')).toBe('#3178c6');
    expect(langColor('C#')).toBe('#178600');
    expect(langColor('Brainfuck')).toBe('#8a8a8a');
  });
});

describe('isTyping', () => {
  it('checks whether the target is inside a text field', () => {
    // Node has no DOM, so a minimal HTMLElement stands in.
    class FakeElement {
      constructor(private readonly editable: boolean) {}
      closest() {
        return this.editable ? this : null;
      }
    }
    vi.stubGlobal('HTMLElement', FakeElement);
    expect(isTyping(new FakeElement(true) as unknown as EventTarget)).toBe(true);
    expect(isTyping(new FakeElement(false) as unknown as EventTarget)).toBe(false);
    expect(isTyping({} as EventTarget)).toBe(false);
    expect(isTyping(null)).toBe(false);
  });
});
