CREATE TYPE "public"."assessment_attempt_status" AS ENUM('running', 'completed', 'released', 'superseded');--> statement-breakpoint
CREATE TABLE "scouting_assessment_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"attempt_number" integer NOT NULL,
	"owner_token" uuid NOT NULL,
	"status" "assessment_attempt_status" DEFAULT 'running' NOT NULL,
	"lease_expires_at" timestamp with time zone NOT NULL,
	"last_heartbeat_at" timestamp with time zone NOT NULL,
	"trace_id" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "scouting_assessment_attempts_number_positive" CHECK ("scouting_assessment_attempts"."attempt_number" >= 1),
	CONSTRAINT "scouting_assessment_attempts_finish_matches_status" CHECK (("scouting_assessment_attempts"."status" = 'running') = ("scouting_assessment_attempts"."finished_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "scouting_assessments" ADD COLUMN "attempt_id" uuid;--> statement-breakpoint
ALTER TABLE "scouting_runs" ADD COLUMN "lease_owner" uuid;--> statement-breakpoint
ALTER TABLE "scouting_runs" ADD COLUMN "lease_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "scouting_assessment_attempts" ADD CONSTRAINT "scouting_assessment_attempts_run_id_scouting_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."scouting_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "scouting_assessment_attempts_run_number_uq" ON "scouting_assessment_attempts" USING btree ("run_id","attempt_number");--> statement-breakpoint
CREATE UNIQUE INDEX "scouting_assessment_attempts_one_running_uq" ON "scouting_assessment_attempts" USING btree ("run_id") WHERE "scouting_assessment_attempts"."status" = 'running';--> statement-breakpoint
ALTER TABLE "scouting_assessments" ADD CONSTRAINT "scouting_assessments_attempt_id_scouting_assessment_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."scouting_assessment_attempts"("id") ON DELETE restrict ON UPDATE no action;