#!/bin/bash
# The live evals on the agents you name (for developers; each costs that agent's quota). Not ion's own nightly check
# (Settings → Agents → Check the agents each night): that one is small and runs inside ion.
#   scripts/evals-nightly.sh                    opencode (its free-tier flash model): the agent evals, then ions as
#                                               project managers, checked against their bars
#   scripts/evals-nightly.sh opencode grok      the same on opencode and Grok Build (Grok costs ~80× more a run)
# Agents: opencode, grok, claude, codex. Results: .ion-evals/<date>-<time>.log, its table at the end; the ion evals'
# rows in .ion-evals/ion-evals-<time>.json. ION_NIGHTLY_PM=0 skips the ion evals.
# To run it each night, add a line to `crontab -e`:  0 3 * * * cd /path/to/ion && scripts/evals-nightly.sh
set -e
cd "$(dirname "$0")/.."
[ $# -gt 0 ] || set -- opencode
for a in "$@"; do
  case "$a" in
    opencode) export ION_LIVE=1 ;;
    grok) export ION_LIVE_GROK=1 ;;
    claude) export ION_LIVE_CLAUDE=1 ;;
    codex) export ION_LIVE_CODEX=1 ;;
    *) echo "Unknown agent: $a (opencode grok claude codex)" >&2; exit 2 ;;
  esac
done
mkdir -p .ion-evals
log=".ion-evals/$(date +%Y-%m-%d-%H%M).log"
status=0
pnpm --filter @ion/daemon exec vitest run src/evals/live.test.ts >"$log" 2>&1 || status=$?
if [ "${ION_NIGHTLY_PM:-1}" != 0 ]; then
  # Ions as project managers (Plan 26): every pm-, inbox-, proactive- and rem- case, 3 runs, then their bars.
  ids=$(grep -ho 'id: "\(pm\|inbox\|proactive\|rem\)-[a-z0-9-]*"' apps/daemon/src/evals/ion-cases-pm*.ts |
    sed 's/id: "//;s/"//' | paste -sd, -)
  export ION_IONS_MODEL_OPENCODE="${ION_IONS_MODEL_OPENCODE:-opencode-go/deepseek-v4.1-flash}"
  before=$(ls -t .ion-evals/ion-evals-*.json 2>/dev/null | head -1)
  ION_IONS_CASES="$ids" pnpm --filter @ion/daemon exec vitest run src/evals/ions.test.ts --silent=false \
    >>"$log" 2>&1 || status=$?
  latest=$(ls -t .ion-evals/ion-evals-*.json 2>/dev/null | head -1)
  if [ -n "$latest" ] && [ "$latest" != "$before" ]; then
    ION_BARS_FILE="$PWD/$latest" pnpm --filter @ion/daemon exec vitest run src/evals/ion-bars.test.ts \
      >>"$log" 2>&1 || status=$?
  fi
fi
echo "$log"
exit $status
