#!/bin/bash
# Build downloadable artifacts locally; this script never uploads or publishes anything.
set -euo pipefail
usage() { echo "Usage: bash scripts/package-desktop.sh <version> <new output directory> [--signed]"; }
if [ "${1:-}" = --help ]; then usage; exit 0; fi
if [ "$#" -lt 2 ] || [ "$#" -gt 3 ] || [ -e "$2" ] || [[ ! "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.-]+)?$ ]]; then
  usage >&2; exit 2
fi
version=$1
out="$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2")"
case "${3:-}" in
  "") signed=0 ;;
  --signed) signed=1 ;;
  *) usage >&2; exit 2 ;;
esac
repo=$(cd "$(dirname "$0")/.." && pwd -P)
case "$(uname -s)" in
  Darwin) bundles=app; os=macos ;;
  Linux) bundles=appimage,deb; os=linux ;;
  *) echo "Use a native macOS or Linux build host." >&2; exit 1 ;;
esac
if [ "$signed" = 1 ]; then
  : "${ION_UPDATER_PUBLIC_KEY:?Set the release updater public key.}"
  : "${TAURI_SIGNING_PRIVATE_KEY:?Set the release updater private key in the build secret store.}"
  if [ "$os" = macos ]; then
    : "${APPLE_SIGNING_IDENTITY:?A Developer ID Application identity is required.}"
    if [ -z "${APPLE_API_KEY_PATH:-}" ] && [ -z "${APPLE_PASSWORD:-}" ]; then
      echo "Provide Apple notarization credentials before building a signed Mac package." >&2
      exit 1
    fi
  fi
else
  unset ION_UPDATER_PUBLIC_KEY TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD
  unset APPLE_SIGNING_IDENTITY APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD
  unset APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH APPLE_PROVIDER_SHORT_NAME
fi
app_only=0
if [ "$os" = macos ] && [ "$signed" = 0 ] && [ "${ION_DESKTOP_APP_ONLY:-0}" = 1 ]; then
  app_only=1
fi

sign_disk_image() (
  keychain_args=()
  if [ -n "${APPLE_CERTIFICATE:-}" ]; then
    # Tauri imports its certificate for the app build only.
    keychain="$work/dmg-signing.keychain-db"
    keychain_password=$(openssl rand -hex 24)
    trap 'security delete-keychain "$keychain"' EXIT
    (umask 077; printf '%s' "$APPLE_CERTIFICATE" | base64 -D > "$work/dmg-signing.p12")
    security create-keychain -p "$keychain_password" "$keychain"
    security unlock-keychain -p "$keychain_password" "$keychain"
    security import "$work/dmg-signing.p12" -k "$keychain" -P "$APPLE_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
    security set-key-partition-list -S apple-tool:,apple: -s -k "$keychain_password" "$keychain" >/dev/null
    keychain_args=(--keychain "$keychain")
  fi
  codesign --sign "$APPLE_SIGNING_IDENTITY" --timestamp ${keychain_args[@]+"${keychain_args[@]}"} "$1"
  codesign --verify "$1"
)

work=$(mktemp -d "${TMPDIR:-/tmp}/ion-desktop-package.XXXXXX")
trap 'rm -rf "$work"' EXIT
cd "$repo"
if [ "$signed" = 0 ] && [ -n "${ION_STAGED_RUNTIME:-}" ]; then
  runtime=$(cd "$ION_STAGED_RUNTIME" && pwd -P)
  [ -x "$runtime/node" ] && [ -f "$runtime/daemon/dist/main.js" ] && [ -f "$runtime/cli/dist/index.js" ]
else
  pnpm install --frozen-lockfile
  pnpm build
  bash scripts/stage-desktop-runtime.sh "$work/ion-runtime"
  runtime="$work/ion-runtime"
fi

export CARGO_TARGET_DIR="${ION_DESKTOP_BUILD_TARGET:-$work/target}" CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-3}"
args=()
if [ "$signed" = 0 ]; then
  args=(--debug)
  # Portable previews isolate ION data without embedding a build host's home path.
  export ION_PACKAGE_PREVIEW=1
  if [ -n "${ION_PACKAGE_SMOKE_HOME:-}" ]; then
    mkdir -p "$ION_PACKAGE_SMOKE_HOME/agents"
  fi
else
  unset ION_PACKAGE_SMOKE_HOME ION_PACKAGE_PREVIEW
fi
config=$(python3 - "$version" "$signed" "$runtime" "$os" <<'PY'
import os
import sys
import json
version, signed, runtime, operating_system = sys.argv[1:]
release = signed == "1"
bundle = {"resources": {runtime: "ion-runtime/"}, "createUpdaterArtifacts": release}
if operating_system == "macos" and not release:
    bundle["macOS"] = {"signingIdentity": "-"}
conf = {
    "version": version,
    "productName": "ion" if release else "ion Preview",
    "identifier": "tech.elseform.ion" if release else "tech.elseform.ion.package-preview",
    "bundle": bundle,
}
if release:
    conf["plugins"] = {"updater": {"pubkey": os.environ["ION_UPDATER_PUBLIC_KEY"]}}
print(json.dumps(conf))
PY
)
profile=release
if [ "$signed" = 0 ]; then profile=debug; fi
if ! pnpm --filter @ion/desktop tauri build ${args[@]+"${args[@]}"} --bundles "$bundles" --config "$config"; then
  echo "Desktop bundling did not complete." >&2
  exit 1
fi

mkdir -p "$out"
root="$CARGO_TARGET_DIR/$profile/bundle"
if [ "$os" = macos ]; then
  app_name=ion
  if [ "$signed" = 0 ]; then app_name="ion Preview"; fi
  ditto "$root/macos/$app_name.app" "$out/$app_name.app"
  if [ "$app_only" = 1 ]; then
    ditto -c -k --sequesterRsrc --keepParent "$out/$app_name.app" "$out/ion-preview-mac.zip"
  else
    arch=$(uname -m)
    if [ "$arch" = arm64 ]; then arch=aarch64; fi
    dmg="$out/${app_name}_${version}_${arch}.dmg"
    python3 -m venv "$work/dmg-venv"
    "$work/dmg-venv/bin/python" -m pip install --disable-pip-version-check \
      dmgbuild==2.0.0 ds-store==1.3.4 mac-alias==2.2.4 pillow==13.0.0
    "$work/dmg-venv/bin/python" scripts/package-macos-dmg.py "$out/$app_name.app" "$dmg"
    if [ "$signed" = 1 ]; then sign_disk_image "$dmg"; fi
  fi
else
  cp "$root"/appimage/*.AppImage "$root"/deb/*.deb "$out/"
fi
if [ "$signed" = 1 ]; then
  find "$root" -type f \( -name '*.app.tar.gz' -o -name '*.sig' \) -exec cp {} "$out/" \;
fi
(cd "$out" && find . -maxdepth 1 -type f ! -name SHA256SUMS.txt -print0 | xargs -0 shasum -a 256 > SHA256SUMS.txt)
printf 'Artifacts: %s\n' "$out"
