#!/usr/bin/env bash
# The live service now runs straight from this checkout (/root/github/inboxtend), so "deploy" is: check that the code
# compiles, save the database, restart the service and wait until it answers. The code itself is rolled back with git.
#   scripts/deploy.sh            restart on the current checkout
#   scripts/deploy.sh --dry-run  check code and rebuild CSS without restarting
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UNIT="${INBOX_TEND_UNIT:-inboxtend}"
PORT="${INBOX_TEND_PORT:-8765}"
DB="${INBOX_TEND_DB:-$SRC/.data/tasks.sqlite3}"
PY="$SRC/.venv/bin/python"
STAMP="$(date +%Y%m%d-%H%M%S)"

[ "$(id -u)" = 0 ] || { echo "Run as root (it restarts $UNIT)." >&2; exit 1; }
[ -x "$PY" ] || { echo "No Python at $PY." >&2; exit 1; }

echo "== 1/5 Checking the code compiles"
"$PY" - "$SRC" <<'PYEOF'
import sys, pathlib
bad = 0
for p in pathlib.Path(sys.argv[1]).rglob('*.py'):
    if any(x in p.parts for x in ('.venv', 'node_modules', '__pycache__')): continue
    try: compile(p.read_text(), str(p), 'exec')
    except SyntaxError as e: print('  syntax error:', p, e); bad += 1
sys.exit(1 if bad else 0)
PYEOF
echo "== 2/5 Rebuilding and checking CSS"
command -v npm >/dev/null || { echo "npm is required to build the stylesheet." >&2; exit 1; }
command -v node >/dev/null || { echo "node is required to check the stylesheet." >&2; exit 1; }
if [ ! -x "$SRC/node_modules/.bin/tailwindcss" ]; then
  (cd "$SRC" && npm ci)
fi
(cd "$SRC" && npm run build:css && node scripts/check_css.mjs)
[ "${1:-}" = "--dry-run" ] && { echo "Dry run: nothing restarted."; exit 0; }

# Fail before touching backups when the host service is inaccessible.
load_state="$(systemctl show --property=LoadState --value "$UNIT")" || {
  echo "Cannot reach systemd for $UNIT. No backups changed or services restarted." >&2
  exit 1
}
[ "$load_state" = loaded ] || { echo "$UNIT is not loaded ($load_state)." >&2; exit 1; }

echo "== 3/5 Saving the database to $SRC/.data/backups"
mkdir -p "$SRC/.data/backups"
if [ -f "$DB" ]; then
  need_kb=$(( ($(stat -c %s "$DB") * 12 / 10) / 1024 + 20480 )); free_kb=$(df -Pk "$SRC/.data" | awk 'NR==2{print $4}')
  [ "$free_kb" -gt "$need_kb" ] || { echo "Not enough disk space for a database backup ($((free_kb/1024)) MB free, $((need_kb/1024)) MB needed). Nothing was changed." >&2; exit 1; }
  OUT="$SRC/.data/backups/tasks-pre-deploy-$STAMP.sqlite3"
  trap 'rm -f "$OUT" "$OUT-journal"' ERR
  "$PY" - "$DB" "$OUT" <<'PYEOF'
import sqlite3, sys, os
src = sqlite3.connect('file:%s?mode=ro' % sys.argv[1], uri=True); dst = sqlite3.connect(sys.argv[2])
with dst: src.backup(dst)
if dst.execute("PRAGMA quick_check").fetchone() != ("ok",):
    sys.exit("Backup integrity check failed")
dst.close(); src.close(); os.chmod(sys.argv[2], 0o600)
PYEOF
  trap - ERR
fi

echo "== 4/5 Restarting $UNIT"
systemctl daemon-reload
systemctl restart "$UNIT"

echo "== 5/5 Waiting for it to answer"
healthy() { curl -fsS --max-time 3 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; }
for _ in $(seq 1 30); do
  if systemctl is-active --quiet "$UNIT" && healthy; then
    # Keep the latest two snapshots. Never prune after a failed backup or restart.
    if [ -n "${OUT:-}" ]; then
      ls -1t "$SRC"/.data/backups/tasks-pre-deploy-*.sqlite3 | tail -n +3 | xargs -r rm -f || true
    fi
    echo "Deployed $STAMP: $UNIT is healthy on port $PORT."
    exit 0
  fi
  sleep 1
done
echo "$UNIT did not come up healthy. Last log lines:" >&2
journalctl -u "$UNIT" -n 15 --no-pager >&2 || true
echo "Undo the last change with git (git revert / git checkout) and run this script again." >&2
exit 1
