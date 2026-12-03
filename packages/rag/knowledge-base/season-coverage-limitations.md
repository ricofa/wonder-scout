---
document_id: season-coverage-limitations
title: Season coverage and limitations
version: 1.1.0
role_id: null
seasons: [2025-26, 2026-27]
source_urls: [https://github.com/nlbair/openplay, https://github.com/vaastav/Fantasy-Premier-League, https://github.com/vaastav/Fantasy-Premier-League/blob/master/DATA_DICTIONARY.md]
reviewed_at: 2026-12-03
usage_rights: project-authored
status: active
---

# Season coverage and limitations

## Season 2025-26

OpenPlay covers the 2025-26 Premier League, as of 2026-05-24. This is the only season with tactical role scoring: advanced playmaker and inside forward. Progressive midfielder and ball-winning midfielder are conditional and not scored. Pressing forward has no pressure data and is not supported.

## Season 2026-27

Only FPL metrics exist. The upstream FPL README states that weekly updates stopped after the 2024-25 season and that three major updates are posted instead: at season start, at the end of the January transfer window, and at season end. So the 2026-27 snapshot is not weekly, and it is not discontinued. At the 2026-11-25 audit reference date, 10 of 38 gameweeks were finished, the last finished kickoff was 2026-11-08, and the snapshot was last committed 2026-11-24. GW11 fixtures had passed kickoff but were not finished, so the snapshot lags at least one gameweek. The 38-gameweek total is the standard Premier League length, not a confirmed figure. There is no tactical peer group and no tactical role scoring. Minimum minutes are pro-rated to 237 for 900 and 118 for 450. Treat any 2026-27 result as an early-season sample. Sources: upstream README; internal audit `docs/spikes/data-feasibility-report.md` §1 (Prompt 07, reference date 2026-11-25).

## Thin pools

At 900 minutes after the identity and age gates, the under-23 pools are: advanced playmaker 10, inside forward 4, progressive midfielder 9 and ball-winning midfielder 9. A brief can return fewer candidates than requested. The output must say so and must not pad the list.

## Evaluation date

Results depend on the evaluation date. Between the 2025-08-01 sensitivity reference and the 2026-05-24 as-of date, band membership changes for 79 players. Every run stores its evaluation date.

## Licence and readiness

The OpenPlay and FPL licences are unresolved (blocker B1). Do not redistribute the data, store it commercially, or produce output about real players on this basis. This knowledge base contains no player data and does not establish real-data readiness.

## Known data gaps

Date of birth is unverified for current FPL data. 19 players (2.3%) have no DOB; they are excluded from age filters and never imputed. Name matching is not a verified identity. The 2025-26 assists metric conflicts with FPL assists, and the cause is not verified.
