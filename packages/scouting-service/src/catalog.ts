import { findSeasonByCode, listSnapshotsByStatus, type Db } from '@wonderscout/db';
import {
  AGE_DEFAULT_MAX,
  AGE_DEFAULT_MIN,
  AGE_MAX_BOUND,
  AGE_MIN_BOUND,
  BRIEF_MAX_LENGTH,
  BRIEF_MIN_LENGTH,
  CANDIDATE_LIMITS,
  CUSTOM_MINUTES_MAX,
  DEFAULT_DISCOVERY_MINUTES,
  MINUTES_PRESETS,
  NINE_POSITION_FAMILIES,
  type AvailabilityReasonCode,
  type CatalogResponse,
  type RoleCatalog,
} from '@wonderscout/shared';
import {
  ROLE_REGISTRY,
  evaluateScouting,
  type RoleDefinition,
  type SeasonCode,
} from '@wonderscout/scouting-engine';
import { ENGINE_PROVENANCE, PROVIDER_PROVENANCE, type PlayerDataProvenance } from '@wonderscout/scouting-engine';
import { requirePrincipal, type ScoutingContext } from './context.js';
import { ScoutingServiceError } from './errors.js';
import { recordedCapabilities, isRegisteredSynthetic } from './guards.js';
import { DISCOVERY_CAPABILITY } from './discovery.js';
import { SUPPORTED_SEASONS } from './constants.js';
import { listSyntheticActiveSnapshots, loadMappedSnapshot, loadValidatedSnapshot } from './read-model.js';

/**
 * The Discover catalog. Everything a user can pick is derived here from the role registry, the active synthetic
 * snapshots and a coverage check run by the deterministic engine. Nothing is a client-side guess.
 *
 * Coverage uses the widest brief the product allows (ages 16–25, no minutes filter, top 3). A narrower brief can
 * still abstain at run time with `insufficient_evidence`; the run reports that honestly and is never back-filled.
 */

/** Snapshots are immutable once active, so a coverage result for one snapshot id can be reused safely. */
const coverageCache = new Map<string, ReadonlyMap<string, AvailabilityVerdict>>();

export interface AvailabilityVerdict {
  available: boolean;
  reasonCode: AvailabilityReasonCode;
  reason: string;
}

const METRIC_LABEL_OVERRIDES: Readonly<Record<string, string>> = {
  big_chances_created: 'Big chances created',
  key_passes: 'Key passes',
  through_balls: 'Through balls',
  big_chances: 'Big chances',
  // Source counts every take-on attempt, successful or not. The label must not imply completed dribbles.
  dribbles: 'Dribble attempts',
};

export function metricLabel(key: string): string {
  const override = METRIC_LABEL_OVERRIDES[key];
  if (override !== undefined) return override;
  const words = key.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function seasonLabel(code: string): string {
  return code.replace('-', '/');
}

function roleFor(roleId: string): RoleDefinition | undefined {
  return ROLE_REGISTRY.find((role) => role.id === roleId);
}

export async function getScoutingCatalog(db: Db, ctx: ScoutingContext): Promise<CatalogResponse> {
  await requirePrincipal(db, ctx);
  const activeSynthetic = await listSyntheticActiveSnapshots(db);

  const seasons: CatalogResponse['seasons'] = [];
  const snapshotBySeason = new Map<string, (typeof activeSynthetic)[number]>();
  for (const code of SUPPORTED_SEASONS) {
    const season = await findSeasonByCode(db, code);
    const snapshot = season ? activeSynthetic.find((s) => s.seasonId === season.id) : undefined;
    if (snapshot !== undefined) snapshotBySeason.set(code, snapshot);
    seasons.push({
      code,
      label: seasonLabel(code),
      snapshot:
        snapshot === undefined
          ? null
          : { snapshotId: snapshot.id, dataAsOf: snapshot.dataAsOf, provenance: 'synthetic' },
    });
  }

  const roles: RoleCatalog[] = [];
  for (const role of ROLE_REGISTRY) {
    const availability: RoleCatalog['availability'] = [];
    for (const code of SUPPORTED_SEASONS) {
      const snapshot = snapshotBySeason.get(code);
      const verdict = await availabilityVerdict(db, role, code, snapshot);
      availability.push({ season: code, ...verdict });
    }
    roles.push({
      id: role.id,
      version: role.version,
      label: role.label,
      status: role.status,
      allowedPositions: [...role.allowedPositions],
      minimumMinutes: role.minimumMinutes,
      minimumPeerCount: role.minimumPeerCount,
      metrics: role.requiredMetrics.map((m) => ({ key: m.key, label: metricLabel(m.key), direction: m.direction, weight: m.weight })),
      availability,
    });
  }

  const positionRoles = new Map<string, string[]>();
  for (const role of ROLE_REGISTRY) {
    for (const position of role.allowedPositions) {
      positionRoles.set(position, [...(positionRoles.get(position) ?? []), role.id]);
    }
  }
  const positions = [...positionRoles.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, roleIds]) => ({ code, roleIds }));

  return {
    discovery: await discoveryCatalogSection(db),
    ageBounds: { min: AGE_MIN_BOUND, max: AGE_MAX_BOUND, defaultMin: AGE_DEFAULT_MIN, defaultMax: AGE_DEFAULT_MAX },
    candidateLimits: [...CANDIDATE_LIMITS],
    briefBounds: { min: BRIEF_MIN_LENGTH, max: BRIEF_MAX_LENGTH },
    seasons,
    positions,
    roles,
  };
}

async function availabilityVerdict(
  db: Db,
  role: RoleDefinition,
  season: SeasonCode,
  snapshot: { id: string; dataAsOf: string } | undefined,
): Promise<AvailabilityVerdict> {
  if (role.status === 'disabled') {
    return { available: false, reasonCode: 'role_disabled', reason: `${role.label} is disabled in this release.` };
  }
  const realGate = realDataGate(role, 'synthetic');
  if (realGate !== undefined) return realGate;
  if (!role.supportedSeasons.includes(season)) {
    return { available: false, reasonCode: 'season_not_supported', reason: `${role.label} is not scored for ${seasonLabel(season)}.` };
  }
  if (snapshot === undefined) {
    return { available: false, reasonCode: 'no_active_snapshot', reason: `No active synthetic data for ${seasonLabel(season)}.` };
  }
  const coverage = await coverageFor(db, snapshot.id);
  const verdict = coverage.get(role.id);
  if (verdict === undefined) {
    return { available: false, reasonCode: 'insufficient_coverage', reason: `${role.label} has no coverage check result.` };
  }
  return verdict;
}

/**
 * Tactical scoring verdict for a provider-data snapshot. Two gates apply in order: the role's real-data status
 * (`realDataGate`), then the recorded `tactical-scoring:<role>` approval. Even when both pass, scoring real provider
 * data is not enabled in this release (engine contract v1.0.0 accepts synthetic fixtures for scoring only).
 */
export function tacticalVerdictForProvider(
  role: RoleDefinition,
  approvedCapabilities: readonly string[],
): AvailabilityVerdict {
  const realGate = realDataGate(role, 'real');
  if (realGate !== undefined) return realGate;
  if (!approvedCapabilities.includes(`tactical-scoring:${role.id}`)) {
    return {
      available: false,
      reasonCode: 'capability_not_approved',
      reason: `Tactical scoring for ${role.label} is not approved for this data.`,
    };
  }
  return {
    available: false,
    reasonCode: 'scoring_not_enabled_for_real_data',
    reason: `Scoring real provider data is not enabled in this release (${role.label}).`,
  };
}

/**
 * Discovery section of the catalog. For each supported season it names the newest active snapshot that the
 * `discovery` capability permits. Synthetic fixtures qualify as before. A provider snapshot qualifies only with recorded
 * activation for discovery. Real rows are labelled `provider-data` and never shown as synthetic.
 */
export async function discoveryCatalogSection(db: Db): Promise<CatalogResponse['discovery']> {
  const seasons: CatalogResponse['discovery']['seasons'] = [];
  for (const code of SUPPORTED_SEASONS) {
    const season = await findSeasonByCode(db, code);
    const label = seasonLabel(code);
    const active = season ? (await listSnapshotsByStatus(db, 'active')).filter((s) => s.seasonId === season.id) : [];
    let chosen: Awaited<ReturnType<typeof loadValidatedSnapshot>> | undefined;
    let blockedByCapability = false;
    for (const snapshot of active) {
      try {
        chosen = await loadValidatedSnapshot(db, snapshot.id, DISCOVERY_CAPABILITY);
        break;
      } catch (error) {
        if (error instanceof ScoutingServiceError && error.code === 'real_data_blocked') {
          blockedByCapability = true;
          continue;
        }
        throw error;
      }
    }
    if (chosen === undefined) {
      seasons.push({
        season: code,
        label,
        snapshot: null,
        available: false,
        reasonCode: blockedByCapability ? 'capability_not_approved' : 'no_active_snapshot',
        reason: blockedByCapability
          ? `Real data is not approved for discovery for ${label}.`
          : `No active data for ${label}.`,
        tacticalScoring: [],
      });
      continue;
    }
    const isSynthetic = isRegisteredSynthetic(chosen.source);
    const provenance: PlayerDataProvenance = isSynthetic ? ENGINE_PROVENANCE : PROVIDER_PROVENANCE;
    const approved = recordedCapabilities(chosen.snapshot) ?? [];
    seasons.push({
      season: code,
      label,
      snapshot: { snapshotId: chosen.snapshot.id, dataAsOf: chosen.snapshot.dataAsOf, provenance },
      available: true,
      reasonCode: 'available',
      reason: `Discovery can run on ${label}.`,
      tacticalScoring: isSynthetic
        ? []
        : ROLE_REGISTRY.filter((role) => role.status !== 'disabled').map((role) => {
            const verdict = tacticalVerdictForProvider(role, approved);
            return { roleId: role.id, available: verdict.available, reasonCode: verdict.reasonCode, reason: verdict.reason };
          }),
    });
  }
  return {
    families: [...NINE_POSITION_FAMILIES],
    minutesPresets: [...MINUTES_PRESETS],
    defaultMinutes: DEFAULT_DISCOVERY_MINUTES,
    customMinutesMax: CUSTOM_MINUTES_MAX,
    seasons,
  };
}

/**
 * Real-data gate. A role whose counting rules are not validated on provider data is unavailable for any real
 * snapshot, and fails closed when the status is missing. Synthetic snapshots are never gated by it, so synthetic
 * scoring keeps every role. Returns undefined when the role may be scored for this provenance.
 */
export function realDataGate(role: RoleDefinition, provenance: 'synthetic' | 'real'): AvailabilityVerdict | undefined {
  if (provenance === 'synthetic' || role.realDataScoring === 'validated') return undefined;
  return {
    available: false,
    reasonCode: 'not_validated_for_real_data',
    reason: `${role.label} is not validated for real provider data yet.`,
  };
}

/**
 * Maps a coverage check outcome to the catalog verdict. Only the engine's `recommended` outcome makes a role
 * selectable. Anything else is reported as insufficient coverage, with the reason the server knows and no invented
 * numbers. Exported so the branch can be tested against real engine output.
 */
export function verdictForOutcome(roleLabel: string, outcome: string): AvailabilityVerdict {
  if (outcome === 'recommended') {
    return { available: true, reasonCode: 'available', reason: `Enough comparable players for ${roleLabel}.` };
  }
  return {
    available: false,
    reasonCode: 'insufficient_coverage',
    reason: `Too few comparable players for ${roleLabel} in this data. Try another role or season.`,
  };
}

async function coverageFor(db: Db, snapshotId: string): Promise<ReadonlyMap<string, AvailabilityVerdict>> {
  const cached = coverageCache.get(snapshotId);
  if (cached !== undefined) return cached;
  const loaded = await loadMappedSnapshot(db, snapshotId);
  const dataAsOf = loaded.snapshot.dataAsOf;
  const verdicts = new Map<string, AvailabilityVerdict>();
  for (const role of ROLE_REGISTRY) {
    if (role.status === 'disabled' || !role.supportedSeasons.includes(loaded.seasonCode)) continue;
    const run = evaluateScouting(
      loaded.mapped.players,
      { season: loaded.seasonCode, roleId: role.id, evaluationDate: dataAsOf, ageMin: AGE_MIN_BOUND, ageMax: AGE_MAX_BOUND, limit: 3 },
      ROLE_REGISTRY,
    );
    verdicts.set(role.id, verdictForOutcome(role.label, run.outcome));
  }
  coverageCache.set(snapshotId, verdicts);
  return verdicts;
}

/** Test hook: clears the per-snapshot coverage cache between isolated test databases. */
export function resetCatalogCacheForTests(): void {
  coverageCache.clear();
}
