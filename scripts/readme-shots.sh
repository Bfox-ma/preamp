#!/usr/bin/env bash
# Rebuilds every image in docs/readme/: demo-mode screenshots (fake data, throwaway profile, the stand-in 'alex'
# account, never your sessions) and the art from scripts/make-readme-art.py. Run from Git Bash after a build:
#   npm run build && bash scripts/readme-shots.sh
# PYTHON picks the interpreter (default: python); it needs Pillow.
set -u
root="$(cd "$(dirname "$0")/.." && pwd)"
out="$root/docs/readme"
tmp="$(mktemp -d)"
cd "$root"
mkdir -p "$out"

bash scripts/shots.sh "$tmp" main grid changes plan-doc workflow-run
for p in hk730 mcintosh nakamichi braun; do
  QUILL_PALETTE="$p" QUILL_GLOW=hifi QUILL_SNAPSHOT="$tmp/pal-$p.png" QUILL_DEMO=1 \
    timeout 40 ./node_modules/electron/dist/electron.exe . >/dev/null 2>&1
done

missing=0
for f in main grid changes plan-doc workflow-run pal-hk730 pal-mcintosh pal-nakamichi pal-braun; do
  [ -f "$tmp/$f.png" ] || { echo "missing: $f.png"; missing=1; }
done
[ "$missing" = 0 ] || { echo "not all screens rendered; docs/readme left as it was"; exit 1; }

"${PYTHON:-python}" scripts/make-readme-art.py "$tmp" || exit 1
rm -rf "$tmp"
echo "docs/readme updated: look at every image before committing"
