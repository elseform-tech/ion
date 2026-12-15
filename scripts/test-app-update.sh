#!/bin/bash
# Build, install, and serve a real signed update to a disposable native app.
set -euo pipefail

usage() {
  cat <<'HELP'
Usage: bash scripts/test-app-update.sh [--no-open]

Build and install an isolated ion 0.1.0 test app and offer a signed update to 0.1.1.
By default, automatically click Update and Restart and verify that the app and engine relaunch.
This leaves your normal ion install and data alone. No sudo, push, merge, or release.
Supports macOS and Linux AppImage. Requires Node 24+, pnpm, Rust, Python 3, OpenSSL,
and the platform build dependencies. Automatic Linux testing uses xvfb-run and xauth.
Use --no-open to keep the feed available for manual testing. Ctrl-C stops the test.
HELP
}
automatic=1
for arg in "$@"; do
  case "$arg" in
    --help|-h) usage; exit 0 ;;
    --no-open) automatic=0 ;;
    *) printf 'Unknown argument: %s\n' "$arg" >&2; exit 2 ;;
  esac
done
tools=(node pnpm cargo python3 openssl curl)
case "$(uname -s)" in
  Darwin)
    platform=darwin
    bundle_type=app
    payload=ion-update.app.tar.gz
    tools+=(ditto xcode-select)
    ;;
  Linux)
    platform=linux
    bundle_type=appimage
    payload=ion-update.AppImage
    if [ "$automatic" = 1 ]; then tools+=(xvfb-run xauth); fi
    ;;
  *) echo "Use a native macOS or Linux build host." >&2; exit 1 ;;
esac
for tool in "${tools[@]}"; do
  if ! command -v "$tool" >/dev/null; then echo "Install $tool first." >&2; exit 1; fi
done
if [ "$platform" = darwin ]; then xcode-select -p >/dev/null; fi
node -e 'if (+process.versions.node.split(".")[0] < 24) { console.error("Install Node 24 or newer."); process.exit(1); }'
cd "$(dirname "$0")/.."
repo=$PWD
umask 077
root=$(mktemp -d "${TMPDIR:-/tmp}/ion-update-test.XXXXXX")
mkdir -p "$root/feed" "$root/home/agents" "$root/install"
server_pid=
cleanup() {
  local status=$?
  if [ "$status" != 0 ]; then
    for log in "$root"/{app,feed,install,build,stage,sign,build-0.1.0,build-0.1.1}.log "$root/home/data/daemon.log"; do
      if [ -s "$log" ]; then tail -n 40 -v "$log" >&2; fi
    done
  fi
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
unset APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH APPLE_PROVIDER_SHORT_NAME ION_DAEMON_BIN
export CARGO_TARGET_DIR="${ION_UPDATE_TEST_TARGET_DIR:-$root/target}" CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-3}"

if [ "$platform" = linux ]; then
  (umask 022; bash scripts/stage-desktop-runtime.sh "$root/runtime") >"$root/stage.log" 2>&1
  export APPIMAGE_EXTRACT_AND_RUN=1
  export CARGO_PROFILE_DEV_DEBUG="${CARGO_PROFILE_DEV_DEBUG:-0}" CARGO_INCREMENTAL="${CARGO_INCREMENTAL:-0}"
fi

build_app() {
  local version=$1 frontend=$2 config
  if [ "$platform" = linux ]; then
    (umask 022; printf '%s\n' "$version" >"$root/runtime/smoke-build-version")
  fi
  config=$(python3 - "$platform" "$version" "$frontend" "$root/runtime" <<'PYCONFIG'
import json
import os
import sys
platform, version, frontend, runtime = sys.argv[1:]
bundle = {"createUpdaterArtifacts": platform == "darwin" and version == "0.1.1"}
if platform == "darwin":
    bundle["macOS"] = {"signingIdentity": "-"}
else:
    bundle["resources"] = {runtime: "ion-runtime/"}
print(json.dumps({
    "productName": "ion Update Test",
    "version": version,
    "identifier": "tech.elseform.ion.update-test",
    "build": {"frontendDist": frontend, "beforeBuildCommand": ""},
    "plugins": {"updater": {"pubkey": os.environ["ION_UPDATER_PUBLIC_KEY"]}},
    "bundle": bundle,
}))
PYCONFIG
)
  (umask 022; pnpm --filter @ion/desktop tauri build --debug --features update-smoke \
    --bundles "$bundle_type" --config "$config") >"$root/build-$version.log" 2>&1
}

bundle="$CARGO_TARGET_DIR/debug/bundle"
echo "Building ion 0.1.1 and signing its update with the disposable key…"
if [ "$platform" = darwin ]; then
  TAURI_SIGNING_PRIVATE_KEY="$root/test-update.key" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" \
    build_app 0.1.1 "$repo/apps/desktop/dist"
  cp "$bundle/macos/ion Update Test.app.tar.gz" "$root/feed/$payload"
  cp "$bundle/macos/ion Update Test.app.tar.gz.sig" "$root/update.sig"
else
  build_app 0.1.1 "$repo/apps/desktop/dist"
  install -m 700 "$bundle/appimage/ion Update Test_0.1.1_"*.AppImage "$root/feed/$payload"
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" pnpm --filter @ion/desktop tauri signer sign \
    --private-key-path "$root/test-update.key" --app-version 0.1.1 "$root/feed/$payload" >"$root/sign.log" 2>&1
  cp "$root/feed/$payload.sig" "$root/update.sig"
fi
arch=$(uname -m)
[ "$arch" != arm64 ] || arch=aarch64
python3 - "$root" "$origin" "$platform-$arch" "$payload" <<'PY'
import json
import sys
from pathlib import Path
root, origin, target, payload = sys.argv[1:]
root = Path(root)
manifest = {
    "version": "0.1.1",
    "notes": "Disposable local update test",
    "platforms": {target: {
        "url": f"{origin}/{payload}",
        "signature": (root / "update.sig").read_text().strip(),
    }},
}
temporary = root / "latest.json"
temporary.write_text(json.dumps(manifest))
temporary.replace(root / "feed/latest.json")
PY

echo "Installing ion 0.1.0 into the isolated folder…"
frontend="$repo/apps/desktop/dist"
if [ "$automatic" = 1 ]; then
  frontend="$root/frontend"
  cp -R "$repo/apps/desktop/dist" "$frontend"
  cat >"$frontend/app-update-smoke.js" <<'DRIVER'
// Use the rail's real buttons in order. Only the old test app loads this script.
const buttons = ["Update ion to 0.1.1", "Restart ion to finish update"];
const next = () => {
  const button = document.querySelector(`button[aria-label="${buttons[0]}"]:not(:disabled)`);
  if (!button) return;
  buttons.shift();
  if (!buttons.length) observer.disconnect();
  button.click();
};
const observer = new MutationObserver(next);
observer.observe(document.body, {
  childList: true, subtree: true, attributeFilter: ["aria-label", "disabled"],
});
next();
DRIVER
  sed 's|</body>|<script defer src="/app-update-smoke.js"></script></body>|' \
    "$repo/apps/desktop/dist/index.html" >"$frontend/index.html"
fi
build_app 0.1.0 "$frontend"
if [ "$platform" = darwin ]; then
  installed="$root/install/ion Update Test.app"
  ditto "$bundle/macos/ion Update Test.app" "$installed"
  [ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$installed/Contents/Info.plist")" = 0.1.0 ]
  codesign --verify --strict "$installed"
else
  installed="$root/install/ion.AppImage"
  install -m 700 "$bundle/appimage/ion Update Test_0.1.0_"*.AppImage "$installed"
  if [ -r /dev/fuse ] && [ -w /dev/fuse ]; then
    unset APPIMAGE_EXTRACT_AND_RUN
  else
    echo 'FUSE is unavailable. Use APPIMAGE_EXTRACT_AND_RUN=1 to open the test AppImage.'
  fi
fi
printf '[ion]\nquick = "fake"\n[access]\njudge = "fake"\n[folders]\nprojects = "%s/projects"\n' "$root" >"$root/home/config.toml"
printf 'Installed 0.1.0: %s\n' "$installed"
printf 'Signed 0.1.1 feed: %s/latest.json\n' "$origin"
if [ "$automatic" = 1 ]; then
  if [ "$platform" = linux ]; then
    xvfb-run -a python3 "$repo/scripts/app-update-smoke-check.py" "$root" "$installed"
  else
    python3 "$repo/scripts/app-update-smoke-check.py" "$root" "$installed"
  fi
  exit 0
fi
printf 'Click Update ion beside Settings, then Restart. Ctrl-C stops the test.\n'
reported=0
while kill -0 "$server_pid" 2>/dev/null; do
  if [ "$reported" = 0 ]; then
    if { [ "$platform" = linux ] && cmp -s "$installed" "$root/feed/$payload"; } ||
       { [ "$platform" = darwin ] &&
         [ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$installed/Contents/Info.plist" 2>/dev/null || true)" = 0.1.1 ] &&
         codesign --verify --strict "$installed"; }; then
      echo "Verified: the installed bundle is now ion 0.1.1."
      reported=1
    fi
  fi
  sleep 1
done
echo "The local update feed stopped." >&2
exit 1
