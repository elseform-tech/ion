"""Verify an automatic relaunch of the disposable macOS app and its engine."""

import json
import os
import plistlib
import signal
import subprocess
import sys
import time
from pathlib import Path


def wait_for(description, check):
    deadline = time.monotonic() + 60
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


def check_restart(root, app):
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


if __name__ == "__main__":
    check_restart(*map(Path, sys.argv[1:]))
