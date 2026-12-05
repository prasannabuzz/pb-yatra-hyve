CREATE TABLE "agency_markup_limits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agency_id" uuid,
	"product_type" varchar(8) NOT NULL,
	"min_amount" numeric(12, 2) DEFAULT 0 NOT NULL,
	"max_amount" numeric(12, 2) NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agency_markup_limits_range_chk" CHECK ("agency_markup_limits"."min_amount" >= 0 and "agency_markup_limits"."max_amount" >= "agency_markup_limits"."min_amount")
);
--> statement-breakpoint
CREATE TABLE "agency_markups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agency_id" uuid NOT NULL,
	"product_type" varchar(8) NOT NULL,
	"origin" varchar(8),
	"destination" varchar(8),
	"calc" varchar(8) NOT NULL,
	"value" numeric(12, 2) NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agency_markups_calc_chk" CHECK ("agency_markups"."calc" in ('FIXED','PERCENT')),
	CONSTRAINT "agency_markups_value_chk" CHECK ("agency_markups"."value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "agency_markup_total" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agency_markup_limits" ADD CONSTRAINT "agency_markup_limits_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_markup_limits" ADD CONSTRAINT "agency_markup_limits_updated_by_staff_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_markups" ADD CONSTRAINT "agency_markups_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_markups" ADD CONSTRAINT "agency_markups_updated_by_agency_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."agency_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agency_markup_limits_scope_uq" ON "agency_markup_limits" USING btree (coalesce("agency_id", '00000000-0000-0000-0000-000000000000'::uuid),"product_type");--> statement-breakpoint
CREATE UNIQUE INDEX "agency_markups_scope_uq" ON "agency_markups" USING btree ("agency_id","product_type",coalesce("origin", ''),coalesce("destination", ''));