#!/usr/bin/env bash
# Screenshot every main screen in demo mode (fake data, no Claude calls, throwaway profile, never
# touches your real sessions). Run from Git Bash after a build:
#   npm run build && bash scripts/shots.sh <outDir> [view...]
# Views: main split agent session-menu session-menu-colors session-colors session-custom blank blank-split inspector worktree worktree-offer accounts changes files files-narrow follow walkthrough draft follow-edits narrow narrow-files narrow-hover rail-peek rail-peek-needs projects-open usage-card strip strip-peek strip-usage strip-projects workflow workflow-run groups groups-open dense dense-groups nowbar nowbar-idle slash drop paste changes-revert changes-unified stacked grid quiet quiet-marks focus-tl focus-tr focus-bl focus-br focus-2 focus-3 focus-rest meters meters-split meters-focus meters-pop meters-narrow wrapup wrapup-pop wrapup-focus tabs tabs-grid tabs-grid-thin tabs-menu slash-pinned slash-grid skills skills-grid slash-hint composer composer-folded menu menu-session menu-edit menu-go menu-alt plan ask-preview ask-shell ask-push ask-fetch ask-mcp ask-batch plan-doc resuming orchestration race preview details-busy details-open details-thin details-done details-quiet
# Each view writes <outDir>/<view>.png; a renderer error log lands next to it as <view>.png.log.
set -u
out="${1:?usage: shots.sh <outDir> [view...]}"; shift
views=("$@"); [ ${#views[@]} -eq 0 ] && views=(main split agent blank inspector accounts changes files follow)
root="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$out"
cd "$root"
for v in "${views[@]}"; do
  png="$out/$v.png"; rm -f "$png" "$png.log"
  view="$v"; [ "$v" = main ] && view=""
  size="${QUILL_SNAP_SIZE:-}"; [ "$v" = meters-narrow ] && size=930x640
  # The sheet opens only once four windows are dealt out: on a busy machine later than the usual 2.5 s.
  wait="${QUILL_SNAP_WAIT:-}"; case "$v" in slash-grid|skills-grid) wait="${wait:-6000}";; esac
  QUILL_SNAP_WAIT="$wait" QUILL_SNAP_SIZE="$size" QUILL_SNAPSHOT="$png" QUILL_DEMO=1 QUILL_VIEW="$view" timeout 40 ./node_modules/electron/dist/electron.exe . >/dev/null 2>&1
  if [ -f "$png" ]; then echo "$v ok $(stat -c %s "$png")"; else echo "$v MISSING"; fi
  [ -f "$png.log" ] && head -c 600 "$png.log"
done
