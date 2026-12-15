"""Verify an automatic relaunch of the disposable native app and its engine."""

import hashlib
import json
import os
import plistlib
import signal
import sqlite3
import subprocess
import sys
import time
from pathlib import Path


def wait_for(description, check, seconds=60):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        result = check()
        if result:
            return result
        time.sleep(0.1)
    raise SystemExit(f"Timed out waiting for {description}")


def pids(executable):
    processes = subprocess.check_output(["ps", "-axww", "-o", "pid=,command="], text=True)
    return [int(pid) for line in processes.splitlines()
            for pid, _, command in [line.strip().partition(" ")] if command.lstrip() == str(executable)]


def daemon_pid(root):
    try:
        return json.loads((root / "home/data/daemon.json").read_text())["pid"]
    except (FileNotFoundError, json.JSONDecodeError):
        return None


def running(pid):
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False


def version(app):
    try:
        with (app / "Contents/Info.plist").open("rb") as info:
            return plistlib.load(info)["CFBundleShortVersionString"]
    except FileNotFoundError:
        return None


def check_macos_restart(root, app):
    executable = app.resolve() / "Contents/MacOS/ion-desktop"
    with (root / "app.log").open("w") as log:
        original = subprocess.Popen([executable], stdout=log, stderr=subprocess.STDOUT)
        try:
            engine = wait_for("the original test engine", lambda: daemon_pid(root))
            print(f"Started ion 0.1.0 (app {original.pid}, engine {engine}).", flush=True)
            wait_for("the signed 0.1.1 update to install", lambda: version(app) == "0.1.1")
            restarted = wait_for(
                "Restart to exit the old app and relaunch ion",
                lambda: [pid for pid in pids(executable) if pid != original.pid]
                if original.poll() is not None else [],
            )
            next_engine = wait_for(
                "the relaunched app's new engine",
                lambda: pid if (pid := daemon_pid(root)) and pid != engine and running(pid) else None,
            )
            if running(engine):
                raise SystemExit(f"The original test engine is still running ({engine})")
            subprocess.run(["codesign", "--verify", "--strict", app], check=True)
            print(f"Verified: Restart relaunched ion 0.1.1 (app {restarted[0]}, engine {next_engine}).")
        finally:
            for pid in pids(executable):
                try:
                    os.kill(pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
            original.wait(timeout=10)


def linux_running(pid):
    try:
        stat = (Path("/proc") / str(pid) / "stat").read_text()
        return stat.rsplit(") ", 1)[1][0] not in "ZX"
    except (OSError, IndexError):
        return False


def appimage_pids(image):
    marker = f"APPIMAGE={image}".encode()
    for process in Path("/proc").iterdir():
        if not process.name.isdigit():
            continue
        try:
            if Path(os.readlink(process / "exe")).name != "ion-desktop":
                continue
            if marker in (process / "environ").read_bytes().split(b"\0"):
                yield int(process.name)
        except OSError:
            continue


def engine_version(pid):
    executable = Path(os.readlink(f"/proc/{pid}/exe"))
    return (executable.parent / "smoke-build-version").read_text().strip()


def digest(path):
    sha = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            sha.update(chunk)
    return sha.hexdigest()


def check_linux_restart(root, image):
    image = image.resolve()
    signed = digest(root / "feed/ion-update.AppImage")
    if digest(image) == signed:
        raise SystemExit("The test install already matches the signed update")
    with (root / "app.log").open("w") as log:
        launcher = subprocess.Popen([image], stdout=log, stderr=subprocess.STDOUT)
        try:
            old_app = wait_for("the original AppImage desktop process", lambda: next(appimage_pids(image), None))
            old_engine = wait_for("the original bundled engine", lambda: daemon_pid(root))
            if engine_version(old_engine) != "0.1.0":
                raise SystemExit("The original AppImage did not start its bundled 0.1.0 engine")
            print(f"Started AppImage 0.1.0 (app {old_app}, engine {old_engine}).", flush=True)
            new_app = wait_for(
                "Restart to exit the old app and relaunch the AppImage",
                lambda: next((pid for pid in appimage_pids(image) if pid != old_app), None)
                if not linux_running(old_app) else None,
                150,
            )
            new_engine = wait_for(
                "the relaunched AppImage's new engine",
                lambda: pid if (pid := daemon_pid(root)) and pid != old_engine and linux_running(pid) else None,
            )
            if linux_running(old_engine) or engine_version(new_engine) != "0.1.1":
                raise SystemExit("Restart did not replace the original engine with the bundled 0.1.1 engine")
            if digest(image) != signed:
                raise SystemExit("The installed AppImage does not match the signed update")
            db = root / "home/data/ion.db"
            with sqlite3.connect(f"{db.as_uri()}?mode=ro", uri=True) as connection:
                if connection.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                    raise SystemExit("The relaunched engine's SQLite database failed quick_check")
            print(f"Verified: Restart relaunched AppImage 0.1.1 (app {old_app} → {new_app}, engine {old_engine} → {new_engine}).")
            print(f"Installed SHA-256 matches signed update: {signed}. SQLite quick_check: ok.")
        finally:
            for pid in appimage_pids(image):
                try:
                    os.kill(pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
            if launcher.poll() is None:
                launcher.terminate()
                launcher.wait(timeout=10)


if __name__ == "__main__":
    check = check_linux_restart if sys.platform == "linux" else check_macos_restart
    check(*map(Path, sys.argv[1:]))
