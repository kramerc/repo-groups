import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { cloudflare } from '@cloudflare/vite-plugin';

/**
 * The short hash of the commit being built, shown in the sidebar, with "-dirty"
 * added if there are uncommitted changes. COMMIT_SHA overrides it: pull request
 * workflows check out a temporary merge commit, not the one that was pushed.
 * Empty outside a git checkout.
 */
function commitVersion(): string {
  const sha = process.env.COMMIT_SHA?.trim();
  if (sha) return sha.slice(0, 7);
  try {
    return execFileSync('git', ['describe', '--always', '--dirty', '--abbrev=7', '--exclude=*'], {
      cwd: import.meta.dirname,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

export default defineConfig(({ command }) => ({
  plugins: [preact(), cloudflare()],
  // Builds only: the dev server's code changes without a commit.
  define: { 'import.meta.env.VITE_COMMIT': JSON.stringify(command === 'build' ? commitVersion() : '') },
}));
