CREATE TABLE "agency_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text,
	"max_depth" integer NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agency_groups_code_unique" UNIQUE("code"),
	CONSTRAINT "agency_groups_depth_chk" CHECK ("agency_groups"."max_depth" >= 0 and "agency_groups"."max_depth" <= 5)
);
--> statement-breakpoint
CREATE TABLE "sub_agent_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agency_id" uuid NOT NULL,
	"name" varchar(80) NOT NULL,
	"description" text,
	"allowed_permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"role_permissions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by_agency_user" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "agency_markups_scope_uq";--> statement-breakpoint
ALTER TABLE "agencies" ADD COLUMN "group_id" uuid;--> statement-breakpoint
ALTER TABLE "agency_markups" ADD COLUMN "applies_to" varchar(8) DEFAULT 'SELF' NOT NULL;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD COLUMN "include_branch" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sub_agent_settings" ADD COLUMN "template_id" uuid;--> statement-breakpoint
ALTER TABLE "sub_agent_settings" ADD COLUMN "role_permissions" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "agency_groups" ADD CONSTRAINT "agency_groups_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_groups" ADD CONSTRAINT "agency_groups_updated_by_staff_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sub_agent_templates" ADD CONSTRAINT "sub_agent_templates_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sub_agent_templates" ADD CONSTRAINT "sub_agent_templates_updated_by_agency_user_agency_users_id_fk" FOREIGN KEY ("updated_by_agency_user") REFERENCES "public"."agency_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sub_agent_templates_name_uq" ON "sub_agent_templates" USING btree ("agency_id",lower("name"));--> statement-breakpoint
ALTER TABLE "agencies" ADD CONSTRAINT "agencies_group_id_agency_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."agency_groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sub_agent_settings" ADD CONSTRAINT "sub_agent_settings_template_id_sub_agent_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."sub_agent_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agencies_group_idx" ON "agencies" USING btree ("group_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agency_markups_scope_uq" ON "agency_markups" USING btree ("agency_id","applies_to","product_type",coalesce("origin", ''),coalesce("destination", ''));--> statement-breakpoint
ALTER TABLE "agency_markups" ADD CONSTRAINT "agency_markups_applies_chk" CHECK ("agency_markups"."applies_to" in ('SELF','BRANCH'));--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_branch_chk" CHECK (not "pricing_rules"."include_branch" or "pricing_rules"."agency_id" is not null);