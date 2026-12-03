---
document_id: role-fit-methodology
title: Role-fit methodology
version: 1.0.0
role_id: null
seasons: [2025-26, 2026-27]
source_urls: []
reviewed_at: 2026-12-03
usage_rights: project-authored
status: active
---

# Role-fit methodology

## Purpose

Role fit is a provisional, engine-computed ranking. It compares candidates on a fixed set of measured metrics for one role and one season. It is an arithmetic summary for shortlisting, not a validated model of football quality. Weights come from the role registry and stay provisional until methodology review.

## How the score is built

Each registered role lists required metrics, each with a direction and a weight; the weights sum to 1.0. Count metrics are normalised per 90 minutes. Each value then gets a mid-rank percentile among same-season peers with the same modal position, the same source and the same metric. The fit score is the weighted combination of those percentiles. The engine computes it. The language model may explain the result but cannot change it.

## Eligibility before scoring

A role is scored only when it is registered, the candidate meets the minimum minutes, the same-position peer pool has at least 20 players, and every required metric is present. Failing a condition gives an abstention, not a score. A role that is not registered returns role_not_supported with no fit score.

## Interpreting a fit score

A high fit score means the candidate ranks well on the role's measured metrics relative to peers in that season. It does not show that the player suits a team's system, is available, or is better than players outside the pool. Explain the metrics that drive the result, not only the total.

## Limits

Provisional weights, one season, one provider and small peer pools all limit confidence. Report minutes next to every score, and say when the peer pool is close to the floor. Some scores use a single provider's counting rules, which are not yet validated against an external reference.
