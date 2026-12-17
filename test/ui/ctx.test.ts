// @vitest-environment happy-dom
import { render } from '@testing-library/preact';
import { h } from 'preact';
import { expect, it, vi } from 'vitest';
import { Sidebar } from '../../src/client/Sidebar';

it('refuses to render app components outside the app', () => {
  // Preact reports the error before rethrowing it; keep the output quiet.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(() => render(h(Sidebar, { onClose: () => {} }))).toThrow('useApp outside AppCtx');
});
