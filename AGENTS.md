# Agent instructions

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
