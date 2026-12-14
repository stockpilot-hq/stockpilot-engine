#!/bin/bash
# Cloud sessions only: whenever the session or a subagent stops, commit and
# push the doc changes (Markdown anywhere, everything under docs/: grilling
# notes, ADRs, research) in every checkout of this repo, worktrees included.
# Code is never autosaved: it goes through /implement-spec. Always exits 0.
[ "$CLAUDE_CODE_REMOTE" = "true" ] || exit 0
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
exec 9>"$(git rev-parse --git-common-dir)/autosave.lock"
flock -w 30 9 || exit 0

DOCS="docs :(glob)**/*.md"
SECRETS='(^|/)(\.env[^/]*|\.dev\.vars[^/]*|[^/]*\.pem|[^/]*\.key|[^/]*credentials[^/]*)$'

save() {
  local dir="$1" gd branch
  cd "$dir" || return
  gd=$(git rev-parse --git-dir)
  # Never commit in the middle of a merge, rebase or cherry-pick.
  for f in MERGE_HEAD rebase-merge rebase-apply CHERRY_PICK_HEAD REVERT_HEAD; do
    [ -e "$gd/$f" ] && return
  done
  [ -n "$(git status --porcelain -- $DOCS)" ] || return
  branch=$(git symbolic-ref --quiet --short HEAD)
  if [ -z "$branch" ] || [ "$branch" = main ]; then
    branch="autosave/$(date -u +%Y%m%d-%H%M%S)-$$"
    git switch -q -c "$branch" || return
  fi
  git add -A -- $DOCS
  git diff --cached --name-only | grep -E "$SECRETS" | xargs -r git reset -q --
  git diff --cached --quiet && return
  git commit -q --no-verify -m "docs: autosave [skip ci]" -- $DOCS || return
  push "$dir"
}

push() {
  local branch
  cd "$1" || return
  branch=$(git symbolic-ref --quiet --short HEAD) || return
  [ "$branch" = main ] && return
  # Push only when there is something the remote lacks.
  if git rev-parse --verify -q "@{u}" >/dev/null; then
    [ -n "$(git rev-list "@{u}..HEAD")" ] || return
  fi
  for i in 1 2 3 4; do
    timeout 60 git push -q -u origin "$branch" 2>/dev/null && return
    sleep $((2 ** i))
  done
}

git worktree list --porcelain | sed -n 's/^worktree //p' | while read -r wt; do
  (save "$wt")
done
exit 0
