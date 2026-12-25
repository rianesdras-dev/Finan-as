#!/usr/bin/env bash
# Publica a pasta app/ no GitHub Pages (branch gh-pages), sem reescrever o histórico.
# Rodar na raiz do repositório, depois do push na main.
# Linhas extras (ex.: Co-Authored-By) podem ir como argumentos; entram no fim do commit.
set -euo pipefail
raiz=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
limpa() { git -C "$raiz" worktree remove --force "$tmp" 2>/dev/null || true; rm -rf "$tmp"; git -C "$raiz" branch -D pages-tmp >/dev/null 2>&1 || true; }
trap limpa EXIT
if git -C "$raiz" fetch -q origin gh-pages 2>/dev/null; then
  git -C "$raiz" worktree add -q --detach "$tmp" FETCH_HEAD
else
  git -C "$raiz" worktree add -q --detach "$tmp"
  git -C "$tmp" checkout -q --orphan pages-tmp
  git -C "$tmp" rm -rfq .
fi
find "$tmp" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -R "$raiz/app/." "$tmp/"
touch "$tmp/.nojekyll"
git -C "$tmp" add -A
if git -C "$tmp" diff --cached --quiet; then echo "gh-pages já está igual à app/"; exit 0; fi
msg="Publica app/ de $(git -C "$raiz" rev-parse --short HEAD)"
if [ $# -gt 0 ]; then msg+=$'\n'; for l in "$@"; do msg+=$'\n'"$l"; done; fi
git -C "$tmp" commit -qm "$msg"
for i in 1 2 3 4; do git -C "$tmp" push -q origin HEAD:gh-pages && break; sleep $((2**i)); done
echo "publicado: $(git -C "$tmp" rev-parse --short HEAD)"
