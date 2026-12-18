"""macOS: pnpm build, stage-desktop-runtime.sh NEW_DIR, then python3 benchmark.py NEW_DIR (tiktoken==0.14.0)."""
import json
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path

import tiktoken

root = Path(sys.argv[1]).resolve()
node = root / "node"
script = Path(__file__).with_suffix(".mjs").resolve()


def tree(pid):
    rows = sp.check_output(["ps", "-axo", "pid=,ppid=,rss=,%cpu="], text=True)
    processes = [row.split() for row in rows.splitlines()]
    ids = {str(pid)}
    while True:
        children = {p for p, parent, *_ in processes if parent in ids}
        if children <= ids:
            break
        ids.update(children)
    return [len(ids), sum(int(r) for p, _, r, _ in processes if p in ids),
            sum(float(c) for p, _, _, c in processes if p in ids)]


def launch(home):
    env = dict(HOME=home, ION_HOME=home, ION_TOUR="1", PATH="/usr/bin:/bin", ION_AGENTS_HOME=home)
    start = time.monotonic()
    with sp.Popen([node, root / "daemon/dist/main.js"], env=env, stdout=sp.DEVNULL) as proc:
        try:
            while not (Path(home) / "data/daemon.json").exists():
                if proc.poll() is not None or time.monotonic() - start > 20:
                    raise RuntimeError("Daemon failed to start")
                time.sleep(.005)
            ready = time.monotonic() - start
            time.sleep(5)
            idle = []
            for _ in range(5):
                time.sleep(1)
                idle.append(tree(proc.pid))
            return dict(readyMs=round(1000 * ready), idleCountKiBPercent=idle)
        finally:
            proc.terminate()
            proc.wait(timeout=10)


with tempfile.TemporaryDirectory() as home:
    result = dict(fresh=launch(home), restart=launch(home))
result.update(json.loads(sp.check_output([node, script], cwd=root / "daemon")))
enc = tiktoken.get_encoding("o200k_base")
result["workerChiefProjectO200k"] = [len(enc.encode(s)) for s in result.pop("prompts")]
files = [p for p in root.rglob("*") if p.is_file()]
result["runtimeFiles"] = len(files)
result["runtimeBytes"] = sum(p.stat().st_size for p in files)
with sp.Popen(["tar", "czf", "-", "-C", root, "."], stdout=sp.PIPE) as archive:
    result["runtimeTgzBytes"] = int(sp.check_output(["wc", "-c"], stdin=archive.stdout))
    if archive.wait():
        raise RuntimeError("archive failed")
print(json.dumps(result, indent=2))
