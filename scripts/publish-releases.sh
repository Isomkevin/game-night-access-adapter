#!/usr/bin/env bash
# Publish installer files as GitHub Releases instead of committing them.
#
#   bash scripts/publish-releases.sh            # publish every version found in releases/
#   bash scripts/publish-releases.sh --dry-run  # show what would be created
#
# Files are read from releases/ (now gitignored). Names decide the release:
#   game-night-access-adapter[-_]<ver>…   → tag adapter-v<ver>
#   extension/game-night-extension[-_]<ver>… → tag extension-v<ver>
# Each tag points at the commit that shipped those files (the most recent commit
# that added one of them), or at the current HEAD for files that were never
# committed (new builds). Existing releases are left alone, so re-running is safe.
# Needs: gh (authenticated with push access), git.
set -euo pipefail
cd "$(dirname "$0")/.."

DRY=0
[[ "${1:-}" == "--dry-run" ]] && DRY=1
REPO="${GH_REPO:-Isomkevin/game-night-access-adapter}"
command -v gh >/dev/null || { echo "Install GitHub CLI (gh) and run: gh auth login"; exit 1; }

declare -A FILES=()
shopt -s nullglob
for f in releases/game-night-access-adapter[-_]* releases/extension/game-night-extension[-_]*; do
  base=$(basename "$f")
  ver=$(sed -E 's/^game-night-(access-adapter|extension)[-_]([0-9]+\.[0-9]+\.[0-9]+).*/\2/' <<<"$base")
  [[ "$base" == game-night-extension* ]] && tag="extension-v$ver" || tag="adapter-v$ver"
  FILES[$tag]+="$f "
done

latest_adapter=$(printf '%s\n' "${!FILES[@]}" | grep '^adapter-v' | sed 's/^adapter-v//' | sort -V | tail -1)

for tag in $(printf '%s\n' "${!FILES[@]}" | sort -V); do
  read -r -a files <<<"${FILES[$tag]}"
  if gh release view "$tag" --repo "$REPO" >/dev/null 2>&1; then
    echo "skip   $tag (already published)"
    continue
  fi
  target=$(git log -1 --diff-filter=A --format=%H -- "${files[@]}" 2>/dev/null || true)
  target=${target:-$(git rev-parse HEAD)}
  ver=${tag#*-v}
  if [[ "$tag" == adapter-v* ]]; then
    title="Desktop adapter v$ver"
    notes="Game Night Access Adapter desktop app v$ver (phone tilt over ADB + local API for the extension).
Linux: \`sudo apt install ./game-night-access-adapter_${ver}_*.deb\` · Windows: run the setup.exe or MSI. See docs/installers.md."
    latest=$([[ "$ver" == "$latest_adapter" ]] && echo --latest || echo --latest=false)
  else
    title="Chrome extension v$ver"
    notes="Game Night Access Adapter Chrome extension v$ver. Install steps: docs/extension-install.md."
    latest=--latest=false
  fi
  echo "create $tag @ ${target:0:7}: ${files[*]##*/}"
  if [[ $DRY == 0 ]]; then
    gh release create "$tag" "${files[@]}" --repo "$REPO" --target "$target" --title "$title" --notes "$notes" $latest
  fi
done
