-- Discovery-based assessment runs (Prompt 24C).
--
-- A run is either a tactical run (role-based, scored against one role; `role_id` required) or a discovery run
-- (position-first, no role; `role_id` null). Existing rows are tactical by default, so tactical history is unchanged.
-- Discovery candidates carry no fit score: the database refuses a non-null fit score on a discovery run.

ALTER TABLE "scouting_runs" ADD COLUMN "run_type" text DEFAULT 'tactical' NOT NULL;--> statement-breakpoint
ALTER TABLE "scouting_runs" ADD CONSTRAINT "scouting_runs_run_type_valid" CHECK ("run_type" IN ('tactical', 'discovery'));--> statement-breakpoint
ALTER TABLE "scouting_runs" ALTER COLUMN "role_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "scouting_runs" ADD CONSTRAINT "scouting_runs_type_role_invariant" CHECK (
  ("run_type" = 'tactical' AND "role_id" IS NOT NULL) OR ("run_type" = 'discovery' AND "role_id" IS NULL)
);--> statement-breakpoint

CREATE OR REPLACE FUNCTION forbid_discovery_fit_score() RETURNS trigger AS $$
DECLARE
  run_type_value text;
BEGIN
  IF NEW.fit_score IS NOT NULL THEN
    SELECT run_type INTO run_type_value FROM scouting_runs WHERE id = NEW.run_id;
    IF run_type_value = 'discovery' THEN
      RAISE EXCEPTION 'discovery run % cannot carry a fit score', NEW.run_id USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

CREATE TRIGGER scouting_candidates_no_discovery_fit_score
  BEFORE INSERT OR UPDATE ON scouting_candidates
  FOR EACH ROW EXECUTE FUNCTION forbid_discovery_fit_score();
