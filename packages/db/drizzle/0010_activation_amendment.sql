-- Capability amendment on an active snapshot (Prompt 24B).
--
-- An active snapshot stays immutable, with one exception: its activation evidence may be replaced, and only that
-- column. The replaced evidence is written to an append-only history table in the same transaction, so the original
-- activation review and every later amendment remain on record. Nothing else on the snapshot can change.

CREATE TABLE snapshot_activation_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_id uuid NOT NULL REFERENCES data_snapshots(id) ON DELETE RESTRICT,
  activated_at timestamptz,
  superseded_at timestamptz NOT NULL DEFAULT now(),
  activation_evidence jsonb NOT NULL
);

CREATE INDEX snapshot_activation_history_snapshot_idx ON snapshot_activation_history (snapshot_id, superseded_at);

CREATE OR REPLACE FUNCTION forbid_active_snapshot_change() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'active' THEN
      RAISE EXCEPTION 'data_snapshots % is active and cannot be deleted', OLD.id USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'active' THEN
    -- Evidence-only amendment: every column except activation_evidence must be unchanged.
    IF NEW.status = 'active'
       AND NEW.activation_evidence IS DISTINCT FROM OLD.activation_evidence
       AND (to_jsonb(NEW) - 'activation_evidence') = (to_jsonb(OLD) - 'activation_evidence') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'data_snapshots % is active and immutable', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION record_superseded_activation() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'active' AND NEW.activation_evidence IS DISTINCT FROM OLD.activation_evidence THEN
    INSERT INTO snapshot_activation_history (snapshot_id, activated_at, activation_evidence)
    VALUES (OLD.id, OLD.activated_at, OLD.activation_evidence);
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER data_snapshots_record_superseded_activation
  AFTER UPDATE ON data_snapshots
  FOR EACH ROW EXECUTE FUNCTION record_superseded_activation();

CREATE OR REPLACE FUNCTION forbid_activation_history_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'snapshot_activation_history is append-only' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER snapshot_activation_history_append_only
  BEFORE UPDATE OR DELETE ON snapshot_activation_history
  FOR EACH ROW EXECUTE FUNCTION forbid_activation_history_change();
