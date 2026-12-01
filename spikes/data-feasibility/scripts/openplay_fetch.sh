#!/usr/bin/env bash
# Downloads the OpenPlay data-v0.1.0 release files that the Premier League audit reads into a
# gitignored folder, then verifies them against the release's SHA256SUMS.txt. Read-only on the source.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
dest="$root/data/raw/openplay/data-v0.1.0"
base="https://github.com/nlbair/openplay/releases/download/data-v0.1.0"

files=(
  checksums.json SHA256SUMS.txt coverage.csv known_gaps.csv data_issues.csv
  competitions.parquet teams.parquet players.parquet matches.parquet
  player_match_stats.parquet events_eng_2425.parquet events_eng_2526.parquet
)

mkdir -p "$dest"
for f in "${files[@]}"; do
  if [[ -s "$dest/$f" ]]; then continue; fi
  ok=0
  for attempt in 1 2 3 4; do
    if curl -fsSL -m 600 -o "$dest/$f.part" "$base/$f"; then
      mv "$dest/$f.part" "$dest/$f"
      ok=1
      break
    fi
    sleep $((attempt * 15))
  done
  if [[ $ok -ne 1 ]]; then
    rm -f "$dest/$f.part"
    echo "download failed: $f" >&2
    exit 1
  fi
done

(cd "$dest" && sha256sum -c --ignore-missing SHA256SUMS.txt)
