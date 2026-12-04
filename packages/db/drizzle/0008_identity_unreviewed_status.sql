ALTER TABLE "player_external_ids" DROP CONSTRAINT "player_external_ids_resolved_only";--> statement-breakpoint
ALTER TABLE "player_external_ids" ADD CONSTRAINT "player_external_ids_resolved_only" CHECK ("player_external_ids"."match_status" IN ('unique_match', 'reviewed_match', 'unreviewed_source_identity'));--> statement-breakpoint
-- TD-31: staged FPL and OpenPlay identities were recorded as unique_match without any B3 review. Relabel only the staged
-- namespaces; active synthetic-fixture identities are not in scope and keep their existing status.
UPDATE "player_external_ids" SET "match_status" = 'unreviewed_source_identity' WHERE "source_namespace" IN ('fpl', 'openplay') AND "match_status" = 'unique_match';
