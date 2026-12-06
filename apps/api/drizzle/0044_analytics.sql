CREATE TABLE "analytics_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"visit_id" varchar(32) NOT NULL,
	"channel" varchar(8) NOT NULL,
	"stage" varchar(10) NOT NULL,
	"product" varchar(20) NOT NULL,
	"route" varchar(60),
	"results" integer,
	"amount" numeric(12, 2),
	"agency_id" uuid,
	"storefront_id" uuid,
	"market" varchar(8),
	"device" varchar(8),
	CONSTRAINT "analytics_events_channel_chk" CHECK ("analytics_events"."channel" in ('WEB','B2B2C','B2B')),
	CONSTRAINT "analytics_events_stage_chk" CHECK ("analytics_events"."stage" in ('SEARCH','OFFER','CHECKOUT','PAYMENT','BOOKED'))
);
--> statement-breakpoint
CREATE TABLE "saved_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_kind" varchar(6) NOT NULL,
	"agency_id" uuid,
	"created_by_staff" uuid,
	"created_by_agency_user" uuid,
	"name" varchar(120) NOT NULL,
	"kind" varchar(30) NOT NULL,
	"window" varchar(12) NOT NULL,
	"filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"schedule" varchar(8) DEFAULT 'NONE' NOT NULL,
	"recipients" text[] DEFAULT '{}'::text[] NOT NULL,
	"next_run_at" timestamp with time zone,
	"last_run_at" timestamp with time zone,
	"last_status" varchar(10),
	"last_error" text,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "saved_reports_owner_chk" CHECK (("saved_reports"."owner_kind" = 'STAFF' and "saved_reports"."agency_id" is null) or ("saved_reports"."owner_kind" = 'AGENCY' and "saved_reports"."agency_id" is not null)),
	CONSTRAINT "saved_reports_schedule_chk" CHECK ("saved_reports"."schedule" in ('NONE','DAILY','WEEKLY','MONTHLY'))
);
--> statement-breakpoint
ALTER TABLE "analytics_events" ADD CONSTRAINT "analytics_events_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analytics_events" ADD CONSTRAINT "analytics_events_storefront_id_agency_storefronts_id_fk" FOREIGN KEY ("storefront_id") REFERENCES "public"."agency_storefronts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_reports" ADD CONSTRAINT "saved_reports_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_reports" ADD CONSTRAINT "saved_reports_created_by_staff_staff_users_id_fk" FOREIGN KEY ("created_by_staff") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_reports" ADD CONSTRAINT "saved_reports_created_by_agency_user_agency_users_id_fk" FOREIGN KEY ("created_by_agency_user") REFERENCES "public"."agency_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "analytics_events_time_idx" ON "analytics_events" USING btree ("occurred_at");--> statement-breakpoint
CREATE INDEX "analytics_events_agency_idx" ON "analytics_events" USING btree ("agency_id","occurred_at");--> statement-breakpoint
CREATE INDEX "saved_reports_owner_idx" ON "saved_reports" USING btree ("owner_kind","agency_id");--> statement-breakpoint
CREATE INDEX "saved_reports_due_idx" ON "saved_reports" USING btree ("next_run_at");