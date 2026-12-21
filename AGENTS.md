# Agent instructions

## Worktrees

A new git worktree has no `node_modules`, no local database and none of the
gitignored local files (`.dev.vars`, `.env`). Before running anything in one,
run:

```sh
npm run worktree:setup
```

It copies the files listed in `.worktreeinclude` from the main checkout,
runs `npm ci`, and gives the worktree its own local database with the sample
data. It skips whatever is done and finishes anything a cut-short run left
half done, so running it again is harmless.

What runs it for you:

- **Claude Code:** a `SessionStart` hook in `.claude/settings.json` runs it
  when a session starts in a worktree (`claude --worktree`, or opening a
  session there). A worktree entered partway through a session gets only the
  files from `.worktreeinclude`: run the command yourself.
- **Codex, Cursor, Conductor:** their configs in the repo run it when they
  create a worktree.
- **T3 Code:** only if the project's settings have a script that runs
  `npm run worktree:setup` on worktree creation; nothing in the repo sets it.

When unsure, run it: if `node_modules` or `.cloudflare/state` is missing,
setup hasn't run.

`npm run dev` picks the next free port when 5173 is taken, so several
worktrees can run it at once: read the URL it prints. Claude Code's preview
(`.claude/launch.json`) is the exception: it needs port 5173, so stop any
other dev server before starting a preview from a worktree.

## Merging pull requests

The repo allows squash merges only, with GitHub's "Default message" for the
squash commit. Merge with `gh pr merge <N> --squash` and never pass
`--subject`, so GitHub supplies the subject.

- **One commit:** pass no body, so GitHub's default message applies.
- **More than one commit:** pass `--body-file <file>` with a summary of what
  the squashed commits do together. Describe the end result rather than the
  history (fold fix-ups and review follow-ups into the change they belong
  to), wrap at 72 columns, and keep every `Co-authored-by:` trailer from the
  commits, deduplicated, at the end.

Count and read the commits with:

```sh
gh pr view <N> --json commits --jq '.commits[] | "- \(.messageHeadline)\n\(.messageBody)"'
```
