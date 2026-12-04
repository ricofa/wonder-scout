# Prompt 23I-F — DOB and identity verification (Gate B evidence package)

Date: 2026-12-04. Reference date for age: 2026-05-24 (snapshot `data_as_of`).
Staging snapshots: FPL 2025/26 `90947da9-704e-4664-91c4-6ec16f372438`; OpenPlay 2025/26 `6db9f288-5ae7-4694-97de-b88f236759e6` (`wonderscout_dev`).
Policy: official profile, or Wikidata date corroborated by an independent reliable source with confirmed identity.
Attempts: 40 unique players of 100 (30 in earlier batches, 10 in this batch). Real-data activation: none. Gate C: blocked.

Persistence: 26 `players` rows set to `dob_verification_status='verified'` with `birth_date` and `dob_source_ref` (OpenPlay `players.id`). CHECK constraint satisfied on all 26. The other 71 `verified` rows in `wonderscout_dev` are pre-existing synthetic fixtures (`synthetic-fixture:dob-v1`) and were not touched.

## 1. Verified players (26) — 9 families covered

| Family | Player | DOB | Age @2026-05-24 | Exact pos (OpenPlay) | Min | Official source(s) |
|---|---|---|---|---|---|---|
| GK | Bart Verbruggen | 2002-08-18 | 23 | GK | 3824 | premierleague.com/players/75709 |
| GK | Senne Lammens | 2002-07-07 | 23 | GK | 3206 | manutd.com/en/players-and-staff/detail/senne-lammens |
| GK | Antonín Kinsky | 2003-03-13 | 23 | GK | 727 * | premierleague.com/players/123998; tottenhamhotspur.com/player/485055/antonin-kinsky |
| CB | Ayden Heaven | 2006-09-22 | 19 | DC | 1039 | premierleague.com/players/133114 ‡; manutd.com/en/players-and-staff/detail/AydenHeaven |
| CB | Leny Yoro | 2005-11-13 | 20 | DC | 1965 | premierleague.com/players/118591; manutd.com/en/players-and-staff/detail/LenyYoro |
| CB | Josh Acheampong | 2006-05-05 | 20 | DC | 767 * | premierleague.com/players/125075 |
| FB | Lewis Hall | 2004-09-08 | 21 | DL | 2483 | premierleague.com/players/108922 ‡ |
| FB | Rico Lewis | 2004-11-21 | 21 | DR | 487 * | premierleague.com/players/99281 |
| FB | Milos Kerkez | 2003-11-07 | 22 | DL | 2542 | liverpoolfc.com/team/mens/player/milos-kerkez |
| FB | Patrick Dorgu | 2004-10-26 | 21 | DML | 1624 | manutd.com/en/players-and-staff/detail/patrick-dorgu |
| FB | Nico O'Reilly | 2005-03-21 | 21 | DL | 2926 | premierleague.com/players/112948; tm.mancity.com/players/nico-oreilly (position conflict, see §4) |
| DMF | Elliot Anderson | 2002-11-06 | 23 | DMC | 3670 | premierleague.com/players/51593 |
| DMF | Yehor Yarmoliuk | 2004-03-01 | 22 | DMC | 2923 | premierleague.com/players/128891 ‡ |
| DMF | Myles Lewis-Skelly | 2006-09-26 | 19 | DMC | 853 * | arsenal.com/node/100787 |
| DMF | Kobbie Mainoo | 2005-04-19 | 21 | DMC | 1901 | premierleague.com/players/108936; manutd.com/en/players-and-staff/detail/kobbie-mainoo |
| DMF | Archie Gray | 2006-03-12 | 20 | DMC | 1677 | tottenhamhotspur.com/player/547701/archie-gray/biography |
| CMF | Mateus Fernandes | 2004-07-10 | 21 | MC | 3310 | whufc.com/player/397 |
| CMF | Lewis Miley | 2006-05-01 | 20 | MC | 1713 | premierleague.com/players/117647; newcastleunited.com/en/teams/mens-team/lewis-miley |
| AMF | Morgan Rogers | 2002-07-26 | 23 | AMC | 3638 | premierleague.com/players/23968 |
| AMF | Jack Hinshelwood | 2005-04-11 | 21 | AMC | 1900 | premierleague.com/players/112739; brightonandhovealbion.com/teams/u18s-team/players/112739/jack-hinshelwood |
| AMF | Lucas Bergvall | 2006-02-02 | 20 | AMC | 1090 | tottenhamhotspur.com/player/570526/lucas-bergvall/biography (profile "Age … 2 Feb 2006"; DOB not labelled, see §4) |
| RWF | Amad Diallo | 2002-07-11 | 23 | AMR | 2602 | premierleague.com/players/69176 |
| LWF | Oscar Bobb | 2003-07-12 | 22 | AML | 1188 | premierleague.com/players/66657 (club field stale, see §4) |
| LWF | Mathys Tel | 2005-04-27 | 21 | AML | 1559 | tottenhamhotspur.com/player/511499/mathys-tel/biography; premierleague.com/players/76614 ‡ |
| LWF | Alejandro Garnacho | 2004-07-01 | 21 | AML | 1429 | premierleague.com/players/68987; manutd.com/en/players-and-staff/detail/AlejandroGarnacho |
| FW | Benjamin Šeško | 2003-05-31 | 22 | FW | 1869 | manutd.com/en/players-and-staff/detail/BenjaminSesko |

\* 450–899 minutes (consideration case under the approved policy).
‡ Premier League URL slug anomaly on a search result for the same ID (see §4). Owner to confirm.

Family counts: GK 3, CB 3, FB 5, DMF 5, CMF 2, AMF 3, RWF 1, LWF 3, FW 1 = 26.
Thin cover: RWF (1 player). Recommend additional RWF candidates if the owner wants a 26–45 range with depth.

## 2. Provisional — not persisted, owner decision required

No official profile found; the date rests on non-official sites. None of these has a confirmed Wikidata item with corroboration.

| Player | Claimed DOB | Family | Min | Age | Why not verified |
|---|---|---|---|---|---|
| Michael Kayode | 2004-07-10 | FB (DR) | 3635 | 21 | ESPN/FotMob only; no Wikidata found. |
| Noah Sadiki | 2004-12-17 | DMF (DMC) | 3234 | 21 | ESPN only; nationality conflict across ESPN pages. |
| Alex Scott | 2003-08-21 | DMF (DMC) | 3153 | 22 | Wikipedia-derived only; Wikidata not retrieved. |
| Chris Rigg | 2007-06-18 | RWF (AMR) | 850 * | 18 | Wikipedia snippet; position/shirt conflicts. |
| Jorrel Hato | 2006-03-07 | CB (DC) | 1313 | 20 | Football Wiki/ESPN; no Wikidata. |
| Tyrique George | 2006-02-04 (Wikidata Q123002942) | LWF (AML) | 469 | 20 | Wikidata date not independently corroborated; PL URL IDs 118442 carry other players' slugs. Below 450 minutes. |
| Estêvão | 2007-04-24 | RWF (AMR) | 957 | 19 | ESPN/VAVEL; no official profile. |
| Yankuba Minteh | 2004-07-22 | RWF (AMR) | 2642 | 21 | ESPN/Sofascore/SuperSport/11v11; no official profile. |
| Lesley Ugochukwu | 2004-03-26 | CMF (MC) | 2555 | 22 | ESPN/11v11; club conflict (Burnley/Chelsea/Galatasaray loan). |

Excluded from this list: Dango Ouattara (born 2002-02-11, age 24 — outside the 18–23 window). Also excluded: Trai Hume (24), Enzo Le Fée (26), Jérémy Doku (24), Rio Ngumoha (17).

## 3. Permission scopes required for Gate B

- `activation` (manifest checksum of the chosen snapshot, reviewer, `reviewedAt`, `evidenceRef`).
- `discovery` capability (real-data discovery, provider-data provenance, not synthetic).
- `assessment` capability (AI assessment for real-data discovery candidates).
- Not requested: `tactical-scoring:*`. Real-data scoring stays gated (Advanced Playmaker not_validated; Inside Forward validated but its scoring capability is not requested here).
- Gate C: blocked. Not part of this package.

The Gate B reviewer (Rico Fajar Afandi) has not signed off. Nothing here records approval.

## 4. Anomalies for owner review

- Premier League URL slug anomalies: IDs 118442 (Tyrique George), 76614 (Mathys Tel), 133114 (Ayden Heaven), 108922 (Lewis Hall), 128891 (Yehor Yarmoliuk), 133890 (Dango Ouattara), 133603 (Lucas Bergvall), 146567 (Patrick Dorgu) appear on search results with other players' names in the slug. Where a club or manufacturer profile confirms the DOB, it is used. Hall and Yarmoliuk rest on PL alone, so they need owner confirmation.
- Lucas Bergvall: the Tottenham profile shows "Age … 2 Feb 2006" with no explicit "date of birth" label. Owner to accept or reject.
- Club fields: Oscar Bobb's PL club is stale. Nico O'Reilly is DL in staging, but the web sources are inconsistent on position. Lesley Ugochukwu's club conflicts across sources.
- Duplicate identity: each OpenPlay player also has an FPL row with `unverified_source_value` (same name, different `players.id`). Only the OpenPlay rows were persisted. Linking the FPL rows to the same person needs an identity-merge decision.
- FPL has no exact position, so FPL-only players cannot be mapped to the nine families.

## 5. Next steps (not done)

- Owner decides the provisional list (§2) and anomalies (§4).
- Real-data activation remains blocked until Gate B sign-off. No snapshot has been activated.
- Remaining attempts: 60 of 100. Verification stopped at 26 verified (the target minimum). Expansion to 45 would need new candidates, mainly RWF and LWF depth.
