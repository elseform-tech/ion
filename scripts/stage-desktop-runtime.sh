#!/bin/bash
# Stage a relocatable ion runtime, on the same OS/architecture that will ship it.
set -euo pipefail
if [ "$#" -ne 1 ] || [ -e "$1" ]; then
  echo "Usage: bash scripts/stage-desktop-runtime.sh <new directory>" >&2
  exit 2
fi
parent=$(cd "$(dirname "$1")" && pwd -P)
output="$parent/$(basename "$1")"
repo=$(cd "$(dirname "$0")/.." && pwd -P)
node_version=v24.23.0
# SHA-256: https://nodejs.org/dist/v24.23.0/SHASUMS256.txt
case "$(uname -s)/$(uname -m)" in
  Darwin/arm64) platform=darwin-arm64; digest=fceeebf57c1f4f18aa6aa92114e60e3a55fa8a31210fffac52a2886b24a957c6 ;;
  Darwin/x86_64) platform=darwin-x64; digest=fea7684ed898b204119a840a8283e7062eb61c5a185c1965996d2ebfc36ef666 ;;
  Linux/aarch64) platform=linux-arm64; digest=bf65da170e4379961830989f2ae8e56cc537797ff836568da955ea66a267a7fd ;;
  Linux/x86_64) platform=linux-x64; digest=87245483164e626bcc267117435d5642609c53df37a26cc51d9545cc9956b49a ;;
  *) echo "Unsupported desktop package target." >&2; exit 1 ;;
esac
stage=$(mktemp -d "$parent/.ion-runtime-stage.XXXXXX")
trap 'rm -rf "$stage"' EXIT
node_name="node-$node_version-$platform"
if [ -n "${ION_NODE_ARCHIVE:-}" ]; then
  cp "$ION_NODE_ARCHIVE" "$stage/node.tar.gz"
else
  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    "https://nodejs.org/dist/$node_version/$node_name.tar.gz" -o "$stage/node.tar.gz"
fi
printf '%s  %s\n' "$digest" "$stage/node.tar.gz" | shasum -a 256 -c
tar -xzf "$stage/node.tar.gz" -C "$stage" "$node_name/bin/node" "$node_name/LICENSE"
mkdir -p "$stage/runtime"
cp "$stage/$node_name/bin/node" "$stage/runtime/node"
cp "$stage/$node_name/LICENSE" "$stage/runtime/NODE-LICENSE.txt"
export PATH="$stage/$node_name/bin:$PATH"
cd "$repo"
for part in daemon cli; do
  dest="$stage/runtime/$part"
  pnpm --config.node-linker=hoisted --filter "@ion/$part" deploy --prod --legacy "$dest"
  printf 'ion desktop runtime\n' >"$dest/.ion-runtime-stage"
  node scripts/prune-desktop-runtime.mjs "$dest"
done
# Workspace deployments can carry local build logs alongside dist files.
find "$stage/runtime" -type d -name .turbo -prune -exec rm -rf {} +
find "$stage/runtime/daemon/node_modules" -path '*/better-sqlite3/prebuilds/*.node' ! -name "$platform.node" -delete
if [ -n "$(find "$stage/runtime" -type l -print -quit)" ]; then
  echo "A symlink remains in the staged runtime; Tauri resources need a portable tree." >&2
  exit 1
fi
(
  cd "$stage/runtime/daemon"
  ../node --input-type=module -e '
    import Database from "better-sqlite3";
    await import("./dist/main.js");
    const db = new Database(":memory:");
    console.log("Bundled Node", process.version, "SQLite", db.prepare("select sqlite_version() as v").get().v);
    db.close();
  '
)
"$stage/runtime/node" "$stage/runtime/cli/dist/index.js" --help >/dev/null
mv "$stage/runtime" "$output"
echo "Staged runtime: $output"
