CREATE TABLE "support_escalations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"from_level" integer NOT NULL,
	"to_level" integer NOT NULL,
	"reason" text NOT NULL,
	"staff_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_escalations_levels_chk" CHECK ("support_escalations"."from_level" between 0 and 2 and "support_escalations"."to_level" between 0 and 2 and "support_escalations"."from_level" <> "support_escalations"."to_level")
);
--> statement-breakpoint
CREATE TABLE "support_sla_policies" (
	"priority" varchar(8) PRIMARY KEY NOT NULL,
	"first_response_minutes" integer NOT NULL,
	"resolution_minutes" integer NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone,
	CONSTRAINT "support_sla_priority_chk" CHECK ("support_sla_policies"."priority" in ('LOW','NORMAL','HIGH','URGENT')),
	CONSTRAINT "support_sla_minutes_chk" CHECK ("support_sla_policies"."first_response_minutes" between 5 and 20160 and "support_sla_policies"."resolution_minutes" between 15 and 43200 and "support_sla_policies"."resolution_minutes" >= "support_sla_policies"."first_response_minutes")
);
--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "first_response_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "resolution_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "paused_seconds" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "paused_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "first_response_breached" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "resolution_breached" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "escalation_level" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "escalated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "auto_closed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "reopen_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "cancellation_id" uuid;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "refund_id" uuid;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "opened_by" uuid;--> statement-breakpoint
ALTER TABLE "support_escalations" ADD CONSTRAINT "support_escalations_ticket_id_support_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."support_tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_escalations" ADD CONSTRAINT "support_escalations_staff_id_staff_users_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_sla_policies" ADD CONSTRAINT "support_sla_policies_updated_by_staff_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_escalations_ticket_idx" ON "support_escalations" USING btree ("ticket_id","created_at");--> statement-breakpoint
CREATE INDEX "support_escalations_created_idx" ON "support_escalations" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_cancellation_id_cancellations_id_fk" FOREIGN KEY ("cancellation_id") REFERENCES "public"."cancellations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_refund_id_refunds_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."refunds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_opened_by_staff_users_id_fk" FOREIGN KEY ("opened_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_tickets_sla_idx" ON "support_tickets" USING btree ("status","first_response_due_at");--> statement-breakpoint
CREATE INDEX "support_tickets_created_idx" ON "support_tickets" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "support_tickets_cancellation_idx" ON "support_tickets" USING btree ("cancellation_id");--> statement-breakpoint
CREATE INDEX "support_tickets_refund_idx" ON "support_tickets" USING btree ("refund_id");--> statement-breakpoint
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_escalation_chk" CHECK ("support_tickets"."escalation_level" between 0 and 2);--> statement-breakpoint
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_paused_chk" CHECK ("support_tickets"."paused_seconds" >= 0);--> statement-breakpoint
CREATE TRIGGER support_escalations_immutable BEFORE UPDATE OR DELETE ON "support_escalations" FOR EACH ROW EXECUTE FUNCTION yh_forbid_change();--> statement-breakpoint
INSERT INTO "support_sla_policies" ("priority", "first_response_minutes", "resolution_minutes") VALUES ('URGENT', 30, 240), ('HIGH', 120, 720), ('NORMAL', 480, 2880), ('LOW', 1440, 5760) ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Existing requests get due times from the default targets. Time already spent waiting for the customer
-- isn't known, so their clocks count it (they can only look later than they were).
UPDATE "support_tickets" t SET
  "first_response_due_at" = t."created_at" + make_interval(mins => p."first_response_minutes"),
  "resolution_due_at" = t."created_at" + make_interval(mins => p."resolution_minutes"),
  "first_response_breached" = coalesce(t."first_response_at" > t."created_at" + make_interval(mins => p."first_response_minutes"), false),
  "resolution_breached" = coalesce(t."resolved_at" > t."created_at" + make_interval(mins => p."resolution_minutes"), false),
  "paused_since" = CASE WHEN t."status" <> 'OPEN' THEN coalesce(t."resolved_at", t."last_staff_message_at", t."updated_at") END,
  "closed_at" = CASE WHEN t."status" = 'CLOSED' THEN coalesce(t."resolved_at", t."updated_at") END
FROM "support_sla_policies" p WHERE p."priority" = t."priority";
