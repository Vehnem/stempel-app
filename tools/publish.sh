#!/bin/sh
# Publish the committed public/ folder to GitHub Pages (branch gh-pages).
set -eu
cd "$(dirname "$0")/.."
python3 tools/build_sw.py --check
if [ -n "$(git status --porcelain -- public)" ]; then
  echo "public/ has uncommitted changes, commit them first." >&2
  exit 1
fi
git fetch -q origin
parent=$(git rev-parse -q --verify refs/remotes/origin/gh-pages || true)
commit=$(git commit-tree "HEAD:public" ${parent:+-p "$parent"} -m "Publish $(git rev-parse --short HEAD)")
git push origin "$commit:refs/heads/gh-pages"
