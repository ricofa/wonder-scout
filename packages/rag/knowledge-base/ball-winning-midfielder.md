---
document_id: ball-winning-midfielder
title: Ball-winning midfielder role
version: 1.0.0
role_id: ball-winning-midfielder
seasons: [2025-26]
source_urls: []
reviewed_at: 2026-12-03
usage_rights: project-authored
status: active
---

# Ball-winning midfielder role

## Status

The ball-winning midfielder is conditional and not scored. No weights are registered. Its three defensive counts are traceable, but the role concept cannot be fully measured.

## Positions

The candidate positions are DMC, MC, DMR and DML. The role is a candidate in the tactical feasibility spike only.

## Available inputs

tackles (Tackle event, documented name). interceptions (Interception event, documented name). ball_recoveries (BallRecovery event, documented name). All three are counts per 90 minutes using OpenPlay minutes, with no nulls in the observed rows.

## Concept gap

Pressing context, such as pressures applied before a turnover, cannot be measured. The release has no Pressure event or qualifier. Any statement about pressing intensity or pressing success is unsupported.

## Interpretation

Counts of tackles, interceptions and recoveries describe defensive actions, not their effectiveness or where they occurred. A high count may reflect a team that defends deep or many duels. Do not treat it as a ball-winning rating.

## Limits

The U23 peer pool at 900 minutes is 9 after the identity and age gates. Report the peer count and say that the role is not scored. Do not infer pressing ability from these counts.
