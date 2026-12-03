---
document_id: schema-field-dictionary
title: Schema and field dictionary
version: 1.1.0
role_id: null
seasons: [2025-26, 2026-27]
source_urls: [https://github.com/nlbair/openplay, https://github.com/vaastav/Fantasy-Premier-League, https://github.com/vaastav/Fantasy-Premier-League/blob/master/DATA_DICTIONARY.md]
reviewed_at: 2026-12-03
usage_rights: project-authored
status: active
---

# Schema and field dictionary

## Sources and keys

OpenPlay (github.com/nlbair/openplay, release data-v0.1.0) provides 2025-26 Premier League event-derived metrics and minutes, tagged source openplay. The FPL historical dataset (github.com/vaastav/Fantasy-Premier-League) provides 2025-26 fantasy data, complete, and 2026-27 fantasy data, partial (10 of 38 gameweeks at the 2026-11-25 audit reference date), tagged source fpl. The upstream README says weekly updates stopped after 2024-25 and that three major updates are posted instead. The upstream DATA_DICTIONARY defines players_raw `code` as "Internal FPL player code" and `id` as "Unique FPL player identifier", and says nothing about either field's stability across seasons.

The FPL `code` is the cross-season matching key that this project uses. It is validated empirically, not guaranteed upstream. In the internal audit, `code` matched 482 of the 672 players in 2026-27 to 2025-26, and 667 of 672 2026-27 `id` values belonged to a different player in 2025-26. Do not join on `id` across seasons. A `code` match still needs a date-of-birth check, and the 10 name differences need review before history is attached. Sources: `docs/spikes/data-feasibility-report.md` §2.2–2.3 and `docs/spikes/data-contracts-provisional.md` (Prompt 07–09B audit).

## Metric fields

key_passes maps to key_passes or the KeyPass qualifier. big_chances_created maps to BigChanceCreated. assists maps to IntentionalGoalAssist. through_balls maps to Throughball. shots maps to MissedShots, SavedShot, ShotOnPost and Goal. goals maps to Goal. big_chances maps to BigChance. dribbles maps to TakeOn. Each is an event count for the period.

## Blocked and partial fields

progressive_passes has a column but no published definition, so it is blocked. passes_completed, passes_final_third and aerials_won are partial because their outcome or location rules are unpublished. pressures is absent from the release, because it has no Pressure event or qualifier.

## Units and rules

Count metrics are normalised per 90 minutes using OpenPlay minutes. FPL minutes are used for eligibility and discovery only. The two minute sources are never combined. Expected points are excluded. Expected goals and expected assists are not used by any MVP role input.

## Identity and duplicates

Event duplicates on season, match, event id and sub-event id occur in 25 to 27 keys per season. A dedupe policy must be set before ingestion. Same-named metrics from different sources are never merged. Identity across sources is a name match that also requires the team and a birth-year check.
