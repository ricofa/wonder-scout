#!/usr/bin/env bash
# Downloads the target FPL season files into data/raw (gitignored) and records checksums and
# last-commit dates in data/raw/MANIFEST.json. Read-only: GET requests only, no credentials used.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
RAW="$HERE/data/raw"
REPO="vaastav/Fantasy-Premier-League"
BRANCH="master"
RAW_BASE="https://raw.githubusercontent.com/$REPO/$BRANCH/data"
API_BASE="https://api.github.com/repos/$REPO"
mkdir -p "$RAW"
FILES=(players_raw.csv cleaned_players.csv teams.csv fixtures.csv player_idlist.csv gws/merged_gw.csv)
for season in 2025-26 2026-27; do
  mkdir -p "$RAW/$season/gws"
  for f in "${FILES[@]}"; do
    curl -fsS -m 300 -o "$RAW/$season/$f" "$RAW_BASE/$season/$f"
  done
done
python3 -I - "$RAW" "$API_BASE" "$BRANCH" <<'PY'
import hashlib, json, pathlib, sys, urllib.request
raw, api, branch = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3]
def last_commit(path):
    req = urllib.request.Request(f"{api}/commits?path={path}&per_page=1", headers={"User-Agent": "data-feasibility-audit"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)[0]["commit"]["committer"]["date"]
manifest = {"repo": "vaastav/Fantasy-Premier-League", "branch": branch, "files": []}
for path in sorted(p for p in raw.rglob("*.csv")):
    rel = path.relative_to(raw).as_posix()
    rec = {"path": rel, "bytes": path.stat().st_size, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
    try:
        rec["last_commit_utc"] = last_commit(f"data/{rel}")
    except Exception as exc:  # record the gap instead of inventing a date
        rec["last_commit_utc"] = None
        rec["last_commit_error"] = type(exc).__name__
    manifest["files"].append(rec)
(raw / "MANIFEST.json").write_text(json.dumps(manifest, indent=2) + "\n")
print(f"manifest: {len(manifest['files'])} files")
PY
