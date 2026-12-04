# Prompt 23I-G — Gate B closure (pending owner sign-off)

Status: superseded by `docs/evidence/23I-H-activation-closure.md`. The owner approved Option 1 for the 23 players below; the snapshot is active for discovery only.

## Proposed eligible OpenPlay subset (23)

Source: `docs/evidence/23I-F-dob-verification.md` §1. Persisted in `wonderscout_dev` as `verified` (birth_date + dob_source_ref).

Excluded from the 26 (unresolved, now reverted to `missing` in dev):
- Lewis Hall (`09baf547-…`): PL-only DOB; PL URL slug names another player; no club confirmation.
- Yehor Yarmoliuk (`c2db79ac-…`): PL-only DOB; same slug anomaly.
- Nico O'Reilly (`100be708-…`): DOB confirmed, but staging position DL conflicts with web sources; position-first family cannot be fixed.

Kept with flagged-but-resolved anomalies: Ayden Heaven and Mathys Tel (PL slug anomaly, DOB confirmed by club sites); Oscar Bobb (stale club field only, no identity or DOB impact); Lucas Bergvall (Tottenham profile "Age … 2 Feb 2006", DOB not labelled — owner to accept this as an official profile).

Family coverage of the 23 (by the exact-label map; database-verified in 23I-H): GK 3, CB 3, FB 2, DMF 5, CMF 2, AMF 3, RWF 1, LWF 3, FW 1 = 23. Patrick Dorgu (exact `DML`) maps to DMF, not FB. The earlier FB 3 counted him in FB and in DMF, which made the total 24.
Thin: RWF (Diallo only), FB (Dorgu, Kerkez, Rico Lewis).

## Mechanism constraint — decision needed before activation

`activateSnapshot` is snapshot-wide. Per-player eligibility is enforced by discovery from `dob_verification_status` (scouting-service mapping.ts). Therefore an activated OpenPlay snapshot exposes every player with a verified DOB and sufficient minutes/age. The 23-player subset is controlled by DOB status only. Options:
1. Accept this: approve the 23 by DOB status; no code change.
2. Require a per-player allowlist at activation. This is a new feature and is not authorized in 23I-G.

## Permission scopes to approve

- `activation` (snapshot manifest checksum, reviewer, reviewedAt, evidenceRef)
- `discovery` capability
- `assessment` capability (only if separately authorized)
- Not requested: `tactical-scoring:*`. Gate C remains blocked.

## Not done (blocked on sign-off)

- Activation of any snapshot.
- Real-data API/UI discovery verification (discovery refuses on non-activated snapshots).
- Commit, push, PR against main.
- Owner sign-off, which must come from Rico Fajar Afandi.

## Outstanding items

- 9 provisional players (Kayode, Sadiki, Alex Scott, Rigg, Hato, Tyrique George, Estêvão, Minteh, Ugochukwu) deferred.
- FPL duplicate rows (`unverified_source_value`) not merged.
- Coverage expansion (RWF, LWF depth) deferred.
