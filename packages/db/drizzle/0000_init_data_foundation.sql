CREATE TYPE "public"."dob_verification_status" AS ENUM('verified', 'unverified_source_value', 'missing', 'invalid');--> statement-breakpoint
CREATE TYPE "public"."position_group" AS ENUM('GK', 'DEF', 'MID', 'FWD');--> statement-breakpoint
CREATE TYPE "public"."rights_status" AS ENUM('permitted', 'restricted', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('created', 'running', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."scouting_outcome" AS ENUM('candidates_found', 'insufficient_evidence', 'role_not_supported');--> statement-breakpoint
CREATE TYPE "public"."snapshot_status" AS ENUM('staging', 'validated', 'active', 'rejected');--> statement-breakpoint
CREATE TABLE "data_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"uri" text NOT NULL,
	"rights_status" "rights_status" DEFAULT 'unknown' NOT NULL,
	"attribution" text,
	"owner" text,
	"checked_at" timestamp with time zone,
	CONSTRAINT "data_sources_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "player_external_ids" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"season_id" uuid NOT NULL,
	"source_namespace" text NOT NULL,
	"external_id" text NOT NULL,
	"match_status" text NOT NULL,
	CONSTRAINT "player_external_ids_resolved_only" CHECK ("player_external_ids"."match_status" IN ('unique_match', 'reviewed_match'))
);
--> statement-breakpoint
CREATE TABLE "players" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"display_name" text NOT NULL,
	"birth_date" date,
	"dob_verification_status" "dob_verification_status" DEFAULT 'missing' NOT NULL,
	"dob_source_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "players_dob_verified_requires_value_and_ref" CHECK ("players"."dob_verification_status" <> 'verified' OR ("players"."birth_date" IS NOT NULL AND "players"."dob_source_ref" IS NOT NULL)),
	CONSTRAINT "players_birth_date_only_when_verified" CHECK ("players"."birth_date" IS NULL OR "players"."dob_verification_status" = 'verified')
);
--> statement-breakpoint
CREATE TABLE "seasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"competition" text DEFAULT 'Premier League' NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	CONSTRAINT "seasons_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"canonical_name" text NOT NULL,
	CONSTRAINT "teams_canonical_name_unique" UNIQUE("canonical_name")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"auth_subject" text NOT NULL,
	"display_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_auth_subject_unique" UNIQUE("auth_subject")
);
--> statement-breakpoint
CREATE TABLE "data_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"season_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"source_checksum" text NOT NULL,
	"import_version" text NOT NULL,
	"data_as_of" date NOT NULL,
	"status" "snapshot_status" DEFAULT 'staging' NOT NULL,
	"coverage_report_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"activated_at" timestamp with time zone,
	CONSTRAINT "data_snapshots_active_has_activation_time" CHECK ("data_snapshots"."status" <> 'active' OR "data_snapshots"."activated_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "player_season_stats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"season_id" uuid NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"team_id" uuid,
	"position_group" "position_group",
	"minutes" integer NOT NULL,
	CONSTRAINT "player_season_stats_minutes_nonnegative" CHECK ("player_season_stats"."minutes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "source_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"source_file" text NOT NULL,
	"source_row_key" text NOT NULL,
	"content_checksum" text NOT NULL,
	"reference_locator" text NOT NULL,
	"raw_value" text
);
--> statement-breakpoint
CREATE TABLE "metric_definitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_namespace" text NOT NULL,
	"metric_key" text NOT NULL,
	"version" integer NOT NULL,
	"unit" text NOT NULL,
	"formula" text NOT NULL,
	"aggregation_policy" text NOT NULL,
	"source_mapping" text NOT NULL,
	CONSTRAINT "metric_definitions_unit_allowed" CHECK ("metric_definitions"."unit" IN ('count', 'minutes', 'ratio', 'per90', 'percentile', 'score'))
);
--> statement-breakpoint
CREATE TABLE "metric_evidence_sources" (
	"metric_observation_id" uuid NOT NULL,
	"source_record_id" uuid NOT NULL,
	CONSTRAINT "metric_evidence_sources_metric_observation_id_source_record_id_pk" PRIMARY KEY("metric_observation_id","source_record_id")
);
--> statement-breakpoint
CREATE TABLE "metric_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"metric_definition_id" uuid NOT NULL,
	"value" numeric(16, 4),
	"null_reason" text,
	"calculation_version" text NOT NULL,
	"reference_group_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "metric_observations_null_has_reason" CHECK (("metric_observations"."value" IS NULL) = ("metric_observations"."null_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "scouting_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"rank" integer NOT NULL,
	"fit_score" integer,
	"coverage" jsonb NOT NULL,
	"evidence" jsonb NOT NULL,
	CONSTRAINT "scouting_candidates_rank_positive" CHECK ("scouting_candidates"."rank" >= 1),
	CONSTRAINT "scouting_candidates_fit_score_range" CHECK ("scouting_candidates"."fit_score" IS NULL OR ("scouting_candidates"."fit_score" >= 0 AND "scouting_candidates"."fit_score" <= 100))
);
--> statement-breakpoint
CREATE TABLE "scouting_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"season_id" uuid NOT NULL,
	"evaluation_date" text NOT NULL,
	"filters" jsonb NOT NULL,
	"role_id" text NOT NULL,
	"scorer_version" text NOT NULL,
	"kb_version" text NOT NULL,
	"run_status" "run_status" DEFAULT 'created' NOT NULL,
	"scouting_outcome" "scouting_outcome",
	"trace_id" text,
	"idempotency_key" text,
	"result" jsonb,
	"errors" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "scouting_runs_outcome_only_when_completed" CHECK ("scouting_runs"."scouting_outcome" IS NULL OR "scouting_runs"."run_status" = 'completed'),
	CONSTRAINT "scouting_runs_completed_has_outcome" CHECK ("scouting_runs"."run_status" <> 'completed' OR "scouting_runs"."scouting_outcome" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "watchlist_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"role_id" text NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"snapshot_as_of" text NOT NULL,
	"note" text,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "player_external_ids" ADD CONSTRAINT "player_external_ids_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_external_ids" ADD CONSTRAINT "player_external_ids_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_snapshots" ADD CONSTRAINT "data_snapshots_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_snapshots" ADD CONSTRAINT "data_snapshots_source_id_data_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."data_sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_season_stats" ADD CONSTRAINT "player_season_stats_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_season_stats" ADD CONSTRAINT "player_season_stats_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_season_stats" ADD CONSTRAINT "player_season_stats_snapshot_id_data_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."data_snapshots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_season_stats" ADD CONSTRAINT "player_season_stats_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_records" ADD CONSTRAINT "source_records_snapshot_id_data_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."data_snapshots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metric_evidence_sources" ADD CONSTRAINT "metric_evidence_sources_metric_observation_id_metric_observations_id_fk" FOREIGN KEY ("metric_observation_id") REFERENCES "public"."metric_observations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metric_evidence_sources" ADD CONSTRAINT "metric_evidence_sources_source_record_id_source_records_id_fk" FOREIGN KEY ("source_record_id") REFERENCES "public"."source_records"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metric_observations" ADD CONSTRAINT "metric_observations_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metric_observations" ADD CONSTRAINT "metric_observations_snapshot_id_data_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."data_snapshots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metric_observations" ADD CONSTRAINT "metric_observations_metric_definition_id_metric_definitions_id_fk" FOREIGN KEY ("metric_definition_id") REFERENCES "public"."metric_definitions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scouting_candidates" ADD CONSTRAINT "scouting_candidates_run_id_scouting_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."scouting_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scouting_candidates" ADD CONSTRAINT "scouting_candidates_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scouting_runs" ADD CONSTRAINT "scouting_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scouting_runs" ADD CONSTRAINT "scouting_runs_snapshot_id_data_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."data_snapshots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scouting_runs" ADD CONSTRAINT "scouting_runs_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watchlist_entries" ADD CONSTRAINT "watchlist_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watchlist_entries" ADD CONSTRAINT "watchlist_entries_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watchlist_entries" ADD CONSTRAINT "watchlist_entries_run_id_scouting_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."scouting_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watchlist_entries" ADD CONSTRAINT "watchlist_entries_snapshot_id_data_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."data_snapshots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "player_external_ids_source_key_uq" ON "player_external_ids" USING btree ("source_namespace","external_id","season_id");--> statement-breakpoint
CREATE INDEX "player_external_ids_player_idx" ON "player_external_ids" USING btree ("player_id");--> statement-breakpoint
CREATE UNIQUE INDEX "data_snapshots_idempotency_uq" ON "data_snapshots" USING btree ("source_id","season_id","source_checksum","import_version");--> statement-breakpoint
CREATE INDEX "data_snapshots_season_status_idx" ON "data_snapshots" USING btree ("season_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "player_season_stats_snapshot_uq" ON "player_season_stats" USING btree ("player_id","season_id","snapshot_id");--> statement-breakpoint
CREATE INDEX "player_season_stats_scope_idx" ON "player_season_stats" USING btree ("season_id","snapshot_id","position_group");--> statement-breakpoint
CREATE UNIQUE INDEX "source_records_row_uq" ON "source_records" USING btree ("snapshot_id","source_row_key");--> statement-breakpoint
CREATE UNIQUE INDEX "metric_definitions_key_version_uq" ON "metric_definitions" USING btree ("source_namespace","metric_key","version");--> statement-breakpoint
CREATE UNIQUE INDEX "metric_observations_natural_uq" ON "metric_observations" USING btree ("player_id","snapshot_id","metric_definition_id","calculation_version");--> statement-breakpoint
CREATE INDEX "metric_observations_snapshot_idx" ON "metric_observations" USING btree ("snapshot_id","metric_definition_id");--> statement-breakpoint
CREATE UNIQUE INDEX "scouting_candidates_run_player_uq" ON "scouting_candidates" USING btree ("run_id","player_id");--> statement-breakpoint
CREATE INDEX "scouting_candidates_run_rank_idx" ON "scouting_candidates" USING btree ("run_id","rank");--> statement-breakpoint
CREATE UNIQUE INDEX "scouting_runs_idempotency_uq" ON "scouting_runs" USING btree ("user_id","idempotency_key") WHERE "scouting_runs"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "watchlist_entries_user_player_run_role_uq" ON "watchlist_entries" USING btree ("user_id","player_id","run_id","role_id");--> statement-breakpoint
CREATE INDEX "watchlist_entries_user_saved_idx" ON "watchlist_entries" USING btree ("user_id","saved_at" DESC NULLS LAST);