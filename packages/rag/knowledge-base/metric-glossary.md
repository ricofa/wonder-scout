---
document_id: metric-glossary
title: Metric glossary
version: 1.0.0
role_id: null
seasons: [2025-26, 2026-27]
source_urls: [https://dataglossary.wyscout.com/progressive_pass, https://dataglossary.wyscout.com/pass_to_penalty_area]
reviewed_at: 2026-12-03
usage_rights: project-authored
status: active
---

# Metric glossary

## Scope and status

This glossary defines the engine metric keys used by the MVP role registry. A definition states what is counted, not how good a player is. Provider definitions appear only for comparison: the engine uses the release names in the schema field dictionary. Where a provider rule is unpublished, the metric is marked as such.

## Engine count metrics

key_passes counts passes that lead directly to a shot, from the OpenPlay KeyPass qualifier. The provider's counting rule is unpublished, so report counts as released. big_chances_created counts chances judged to have a high probability of becoming a goal. assists counts passes that lead directly to a goal. through_balls counts attempted passes into the space behind a defensive line.

## Shots, goals and dribbles

shots counts attempts: missed, saved, hit the post and scored. goals counts scored attempts and excludes own goals. big_chances counts chances with a high probability of a goal; the judgement is the provider's and must be stated with any figure. dribbles counts take-on attempts. Completion is not used by any MVP input.

## Per-90 normalisation

A count metric per 90 minutes is count x 90 / minutes played, for the same season and source. Rates such as pass completion are not normalised. Minutes are OpenPlay expanded minutes, about 12.5% above FPL minutes, and the two are never combined. Per-90 values are unstable for very small samples.

## Provider definitions for comparison

Wyscout defines a progressive pass by how far it moves the ball toward the opponent's goal: 30 m within the own half, 15 m across halves, 10 m within the opponent's half. The engine has no progressive-pass input; progressive_passes is blocked because its definition is unpublished. Wyscout defines a pass to penalty area as a pass starting outside the opponent's penalty area whose next touch is inside it. Neither definition is an engine metric.

## Excluded from scoring

Expected goals, expected assists and expected points are not used by any MVP role input. They are excluded from scoring by validation. Do not describe a player as expected to score or create from them.
