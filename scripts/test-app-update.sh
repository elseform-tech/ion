#!/bin/bash
# Build, install, and serve a real signed update to a disposable macOS app.
set -euo pipefail

usage() {
  cat <<'HELP'
Usage: bash scripts/test-app-update.sh [--no-open]

Build and install an isolated ion 0.1.0 test app and offer a signed update to 0.1.1.
This leaves your normal ion install and data alone. No sudo, push, merge, or release.
Requires macOS, Node 24+, pnpm, Rust, Xcode Command Line Tools, Python 3 and OpenSSL.
Keep this terminal open while testing; Ctrl-C stops the feed and test daemon.
HELP
}
open_app=1
for arg in "$@"; do
  case "$arg" in
    --help|-h) usage; exit 0 ;;
    --no-open) open_app=0 ;;
    *) printf 'Unknown argument: %s\n' "$arg" >&2; exit 2 ;;
  esac
done
if [ "$(uname -s)" != Darwin ]; then echo "The ion app update test requires macOS." >&2; exit 1; fi
for tool in node pnpm cargo python3 openssl curl ditto xcode-select; do
  if ! command -v "$tool" >/dev/null; then echo "Install $tool first." >&2; exit 1; fi
done
xcode-select -p >/dev/null
node -e 'if (+process.versions.node.split(".")[0] < 24) { console.error("Install Node 24 or newer."); process.exit(1); }'
cd "$(dirname "$0")/.."
repo=$PWD
umask 077
root=$(mktemp -d "${TMPDIR:-/tmp}/ion-update-test.XXXXXX")
mkdir -p "$root/feed" "$root/agents" "$root/home" "$root/install"
server_pid=
cleanup() {
  if [ -f "$root/home/data/daemon.json" ]; then
    ION_HOME="$root/home" node "$repo/apps/cli/dist/index.js" daemon stop >/dev/null 2>&1 || true
  fi
  if [ -n "$server_pid" ]; then kill "$server_pid" 2>/dev/null || true; fi
  rm -f "$root/ca.key" "$root/server.key" "$root/test-update.key" "$root/keygen.log"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
echo "Isolated update test: $root"

openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj '/CN=ION local update test CA' \
  -keyout "$root/ca.key" -out "$root/ca.pem" >"$root/tls.log" 2>&1
openssl req -new -newkey rsa:2048 -nodes -subj '/CN=ION local update test' \
  -keyout "$root/server.key" -out "$root/server.csr" >>"$root/tls.log" 2>&1
printf 'basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:127.0.0.1\n' >"$root/server.ext"
openssl x509 -req -days 2 -in "$root/server.csr" -CA "$root/ca.pem" -CAkey "$root/ca.key" \
  -CAcreateserial -out "$root/server.pem" -extfile "$root/server.ext" >>"$root/tls.log" 2>&1

python3 "$repo/scripts/app-update-test-feed.py" "$root" >"$root/feed.log" 2>&1 &
server_pid=$!
for _ in $(seq 1 50); do
  [ -s "$root/origin" ] && break
  kill -0 "$server_pid" 2>/dev/null || { echo "Test feed failed; see $root/feed.log" >&2; exit 1; }
  sleep 0.1
done
[ -s "$root/origin" ] || { echo "Test feed did not start." >&2; exit 1; }
origin=$(cat "$root/origin")
[ "$(curl --noproxy "*" --cacert "$root/ca.pem" --silent --show-error --output /dev/null --write-out '%{http_code}' "$origin/latest.json")" = 204 ]

pnpm install --frozen-lockfile >"$root/install.log" 2>&1
pnpm build >"$root/build.log" 2>&1
pnpm --filter @ion/desktop tauri signer generate --ci --password "" \
  --write-keys "$root/test-update.key" >"$root/keygen.log" 2>&1
export ION_UPDATER_PUBLIC_KEY="$(cat "$root/test-update.key.pub")"
export ION_UPDATE_SMOKE_URL="$origin/latest.json" ION_UPDATE_SMOKE_CA="$root/ca.pem" ION_UPDATE_SMOKE_HOME="$root/home"
# Do not use any existing production signing configuration.
unset TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD APPLE_SIGNING_IDENTITY APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD
unset APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH APPLE_PROVIDER_SHORT_NAME
export CARGO_TARGET_DIR="${ION_UPDATE_TEST_TARGET_DIR:-$root/target}" CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-3}"

build_app() {
  local version=$1 updater=$2 config
  config=$(python3 - "$version" "$updater" <<'PYCONFIG'
import json
import os
import sys
print(json.dumps({
    "productName": "ion Update Test",
    "version": sys.argv[1],
    "identifier": "tech.elseform.ion.update-test",
    "plugins": {"updater": {"pubkey": os.environ["ION_UPDATER_PUBLIC_KEY"]}},
    "bundle": {"createUpdaterArtifacts": sys.argv[2] == "true", "macOS": {"signingIdentity": "-"}},
}))
PYCONFIG
)
  # The repo currently pins Rust Tauri 2.12 and the JS API 2.13. This override is for the isolated debug fixture only.
  pnpm --filter @ion/desktop tauri build --debug --ignore-version-mismatches --features update-smoke --bundles app --config "$config" >"$root/build-$version.log" 2>&1 ||
    { echo "Could not build ion $version; see $root/build-$version.log" >&2; tail -30 "$root/build-$version.log" >&2; return 1; }
}
bundle="$CARGO_TARGET_DIR/debug/bundle/macos/ion Update Test.app"
echo "Building ion 0.1.1 and signing its update with the disposable key…"
TAURI_SIGNING_PRIVATE_KEY="$root/test-update.key" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" build_app 0.1.1 true
cp "$bundle.tar.gz" "$root/feed/ion-update.app.tar.gz"
cp "$bundle.tar.gz.sig" "$root/update.sig"
arch=$(uname -m)
[ "$arch" != arm64 ] || arch=aarch64
python3 - "$root" "$origin" "$arch" <<'PY'
import json
import sys
from pathlib import Path
root, origin, arch = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
manifest = {
    "version": "0.1.1",
    "notes": "Disposable local update test",
    "platforms": {f"darwin-{arch}": {
        "url": f"{origin}/ion-update.app.tar.gz",
        "signature": (root / "update.sig").read_text().strip(),
    }},
}
temporary = root / "latest.json"
temporary.write_text(json.dumps(manifest))
temporary.replace(root / "feed/latest.json")
PY

echo "Installing ion 0.1.0 into the isolated folder…"
build_app 0.1.0 false
installed="$root/install/ion Update Test.app"
ditto "$bundle" "$installed"
[ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$installed/Contents/Info.plist")" = 0.1.0 ]
codesign --verify --strict "$installed"
printf '[ion]\nquick = "fake"\n[access]\njudge = "fake"\n[folders]\nprojects = "%s/projects"\n' "$root" >"$root/home/config.toml"
ION_HOME="$root/home" ION_AGENTS_HOME="$root/agents" ION_ALLOW_FAKE=1 ION_DEBUG=1 \
  node "$repo/apps/cli/dist/index.js" daemon start >"$root/daemon-start.log" 2>&1
printf 'Installed 0.1.0: %s\n' "$installed"
printf 'Signed 0.1.1 feed: %s/latest.json\n' "$origin"
printf 'Click Update ion beside Settings, then Restart. Ctrl-C stops the test.\n'
if [ "$open_app" = 1 ]; then open "$installed"; fi
# Keep the fixture alive while someone tries the installed app; print a result once the bundle changes.
reported=0
while kill -0 "$server_pid" 2>/dev/null; do
  if [ "$reported" = 0 ] && [ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$installed/Contents/Info.plist" 2>/dev/null || true)" = 0.1.1 ]; then
    if codesign --verify --strict "$installed"; then
      echo "Verified: the installed bundle is now ion 0.1.1."
      reported=1
    fi
  fi
  sleep 1
done
echo "The local update feed stopped." >&2
exit 1
