"""Stage the installers, update feed and checksums from a two-platform build."""
import hashlib
import json
from pathlib import Path
import shutil
import sys


def stage(packages, release, version, repository):
    macos = packages / "ion-macos-arm64"
    linux = packages / "ion-linux-x64"
    prefix = f"ion-{version}"
    files = [
        (macos, "*.dmg", f"{prefix}-macos-arm64.dmg"),
        (macos, "*.app.tar.gz", f"{prefix}-macos-arm64.app.tar.gz"),
        (linux, "*.AppImage", f"{prefix}-linux-x64.AppImage"),
        (linux, "*.deb", f"{prefix}-linux-x64.deb"),
    ]
    release.mkdir()
    for folder, pattern, filename in files:
        source, = folder.glob(pattern)
        shutil.copyfile(source, release / filename)
        if pattern in {"*.app.tar.gz", "*.AppImage"}:
            shutil.copyfile(source.with_name(source.name + ".sig"), release / (filename + ".sig"))

    platforms = {}
    base = f"https://github.com/{repository}/releases/download/v{version}"
    for platform, filename in {
        "darwin-aarch64": f"{prefix}-macos-arm64.app.tar.gz",
        "linux-x86_64": f"{prefix}-linux-x64.AppImage",
    }.items():
        signature = (release / (filename + ".sig")).read_text().strip()
        if not signature:
            raise ValueError(f"{filename} is missing its updater signature")
        platforms[platform] = {"url": f"{base}/{filename}", "signature": signature}
    (release / "latest.json").write_text(json.dumps({"version": version, "platforms": platforms}, indent=2) + "\n")

    checksums = []
    for path in sorted(release.iterdir()):
        with path.open("rb") as source:
            checksums.append(f"{hashlib.file_digest(source, 'sha256').hexdigest()}  {path.name}\n")
    (release / "SHA256SUMS.txt").write_text("".join(checksums))


if __name__ == "__main__":
    packages, release, version, repository = sys.argv[1:]
    stage(Path(packages), Path(release), version, repository)
