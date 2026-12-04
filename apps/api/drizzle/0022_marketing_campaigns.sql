CREATE TABLE "campaign_recipients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"user_id" uuid,
	"email" varchar(254) NOT NULL,
	"status" varchar(8) DEFAULT 'PENDING' NOT NULL,
	"skip_reason" varchar(120),
	"outbox_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_recipients_status_chk" CHECK ("campaign_recipients"."status" in ('PENDING','QUEUED','SKIPPED'))
);
--> statement-breakpoint
CREATE TABLE "email_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"title" varchar(200) NOT NULL,
	"subject" varchar(200) NOT NULL,
	"content" jsonb NOT NULL,
	"audience" varchar(12) NOT NULL,
	"status" varchar(10) DEFAULT 'PREPARING' NOT NULL,
	"recipient_count" integer,
	"created_by" uuid,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_campaigns_entry_id_unique" UNIQUE("entry_id"),
	CONSTRAINT "email_campaigns_status_chk" CHECK ("email_campaigns"."status" in ('PREPARING','SENDING','DONE','CANCELLED'))
);
--> statement-breakpoint
CREATE TABLE "marketing_consent_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"granted" boolean NOT NULL,
	"source" varchar(20) NOT NULL,
	"wording" varchar(20),
	"campaign_id" uuid,
	"ip" varchar(64),
	"user_agent" varchar(200),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_consent_log_source_chk" CHECK ("marketing_consent_log"."source" in ('REGISTRATION','ACCOUNT','UNSUBSCRIBE_PAGE','ONE_CLICK','STAFF'))
);
--> statement-breakpoint
CREATE TABLE "marketing_suppressions" (
	"email" varchar(254) PRIMARY KEY NOT NULL,
	"reason" varchar(12) NOT NULL,
	"note" varchar(300),
	"campaign_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_suppressions_reason_chk" CHECK ("marketing_suppressions"."reason" in ('UNSUBSCRIBED','MANUAL','BOUNCED','COMPLAINT'))
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "marketing_consent" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "marketing_consent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_campaign_id_email_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."email_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_outbox_id_notification_outbox_id_fk" FOREIGN KEY ("outbox_id") REFERENCES "public"."notification_outbox"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_campaigns" ADD CONSTRAINT "email_campaigns_entry_id_cms_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."cms_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_campaigns" ADD CONSTRAINT "email_campaigns_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_consent_log" ADD CONSTRAINT "marketing_consent_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_suppressions" ADD CONSTRAINT "marketing_suppressions_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_recipients_uq" ON "campaign_recipients" USING btree ("campaign_id","email");--> statement-breakpoint
CREATE INDEX "campaign_recipients_pending_idx" ON "campaign_recipients" USING btree ("campaign_id","status");--> statement-breakpoint
CREATE INDEX "marketing_consent_log_user_idx" ON "marketing_consent_log" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "marketing_consent_log_campaign_idx" ON "marketing_consent_log" USING btree ("campaign_id");