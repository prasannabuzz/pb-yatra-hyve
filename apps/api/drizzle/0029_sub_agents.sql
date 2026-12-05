CREATE TABLE "sub_agent_settings" (
	"agency_id" uuid PRIMARY KEY NOT NULL,
	"allowed_permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"commission_share_percent" numeric(5, 2) DEFAULT 0 NOT NULL,
	"updated_by_agency_user" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sub_agent_settings_share_chk" CHECK ("sub_agent_settings"."commission_share_percent" >= 0 and "sub_agent_settings"."commission_share_percent" <= 100)
);
--> statement-breakpoint
ALTER TABLE "credit_limits" ADD COLUMN "set_by_agency_user" uuid;--> statement-breakpoint
ALTER TABLE "sub_agent_settings" ADD CONSTRAINT "sub_agent_settings_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sub_agent_settings" ADD CONSTRAINT "sub_agent_settings_updated_by_agency_user_agency_users_id_fk" FOREIGN KEY ("updated_by_agency_user") REFERENCES "public"."agency_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_limits" ADD CONSTRAINT "credit_limits_set_by_agency_user_agency_users_id_fk" FOREIGN KEY ("set_by_agency_user") REFERENCES "public"."agency_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agencies" ADD CONSTRAINT "agencies_parent_not_self_chk" CHECK ("agencies"."parent_agency_id" is null or "agencies"."parent_agency_id" <> "agencies"."id");