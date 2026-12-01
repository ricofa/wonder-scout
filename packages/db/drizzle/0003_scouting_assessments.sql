CREATE TYPE "public"."assessment_status" AS ENUM('validated', 'abstained', 'failed');--> statement-breakpoint
CREATE TABLE "scouting_assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"status" "assessment_status" NOT NULL,
	"model_id" text NOT NULL,
	"tool_call_count" integer DEFAULT 0 NOT NULL,
	"assessment" jsonb,
	"reasons" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scouting_assessments_tool_calls_range" CHECK ("scouting_assessments"."tool_call_count" >= 0 AND "scouting_assessments"."tool_call_count" <= 5),
	CONSTRAINT "scouting_assessments_payload_matches_status" CHECK (("scouting_assessments"."status" = 'validated') = ("scouting_assessments"."assessment" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "scouting_assessments" ADD CONSTRAINT "scouting_assessments_run_id_scouting_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."scouting_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "scouting_assessments_run_uq" ON "scouting_assessments" USING btree ("run_id");