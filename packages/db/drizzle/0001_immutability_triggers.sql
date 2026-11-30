-- Immutability guards from TDD §3.2 ("immutable on activation") and §3.4 (finalized runs immutable).
-- Drizzle cannot express these as column constraints, so they are enforced here as triggers.

-- 1. An active snapshot cannot be updated or deleted.
CREATE OR REPLACE FUNCTION forbid_active_snapshot_change() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'active' THEN
      RAISE EXCEPTION 'data_snapshots % is active and cannot be deleted', OLD.id USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'active' THEN
    RAISE EXCEPTION 'data_snapshots % is active and immutable', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER data_snapshots_immutable_when_active
  BEFORE UPDATE OR DELETE ON data_snapshots
  FOR EACH ROW EXECUTE FUNCTION forbid_active_snapshot_change();

-- 2. Evidence rows cannot be inserted into, updated in, or deleted from an active snapshot.
CREATE OR REPLACE FUNCTION forbid_writes_to_active_snapshot() RETURNS trigger AS $$
DECLARE
  target_snapshot uuid;
  snapshot_status_value snapshot_status;
BEGIN
  IF TG_OP = 'DELETE' THEN
    target_snapshot := OLD.snapshot_id;
  ELSE
    target_snapshot := NEW.snapshot_id;
  END IF;

  SELECT status INTO snapshot_status_value FROM data_snapshots WHERE id = target_snapshot;
  IF snapshot_status_value = 'active' THEN
    RAISE EXCEPTION '% on % targets active snapshot %', TG_OP, TG_TABLE_NAME, target_snapshot
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER source_records_immutable_when_active
  BEFORE INSERT OR UPDATE OR DELETE ON source_records
  FOR EACH ROW EXECUTE FUNCTION forbid_writes_to_active_snapshot();

CREATE TRIGGER player_season_stats_immutable_when_active
  BEFORE INSERT OR UPDATE OR DELETE ON player_season_stats
  FOR EACH ROW EXECUTE FUNCTION forbid_writes_to_active_snapshot();

CREATE TRIGGER metric_observations_immutable_when_active
  BEFORE INSERT OR UPDATE OR DELETE ON metric_observations
  FOR EACH ROW EXECUTE FUNCTION forbid_writes_to_active_snapshot();

-- 3. A finalized scouting run (completed or failed) is immutable. Its candidates are also frozen.
CREATE OR REPLACE FUNCTION forbid_finalized_run_change() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.run_status IN ('completed', 'failed') THEN
      RAISE EXCEPTION 'scouting_runs % is finalized and cannot be deleted', OLD.id USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.run_status IN ('completed', 'failed') THEN
    RAISE EXCEPTION 'scouting_runs % is finalized and immutable', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER scouting_runs_immutable_when_final
  BEFORE UPDATE OR DELETE ON scouting_runs
  FOR EACH ROW EXECUTE FUNCTION forbid_finalized_run_change();

CREATE OR REPLACE FUNCTION forbid_candidate_change_for_final_run() RETURNS trigger AS $$
DECLARE
  target_run uuid;
  run_status_value run_status;
BEGIN
  IF TG_OP = 'DELETE' THEN
    target_run := OLD.run_id;
  ELSE
    target_run := NEW.run_id;
  END IF;
  SELECT run_status INTO run_status_value FROM scouting_runs WHERE id = target_run;
  IF run_status_value IN ('completed', 'failed') THEN
    RAISE EXCEPTION '% on scouting_candidates targets finalized run %', TG_OP, target_run
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER scouting_candidates_immutable_when_final
  BEFORE INSERT OR UPDATE OR DELETE ON scouting_candidates
  FOR EACH ROW EXECUTE FUNCTION forbid_candidate_change_for_final_run();
