#!/bin/bash
# Gives every session what the vendored Matt Pocock skills expect to be
# "provided": the issue tracker and the triage labels, plus the handoff note.
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
for s in to-spec to-tickets implement-spec triage tdd code-review; do
  [ -f ".claude/skills/$s/SKILL.md" ] || echo "WARNING: skill $s is missing from .claude/skills"
done
echo "Matt Pocock skills are set up for this repo. Issue tracker and triage labels follow."
echo
cat docs/agents/issue-tracker.md docs/agents/triage-labels.md docs/handoff.md
exit 0
