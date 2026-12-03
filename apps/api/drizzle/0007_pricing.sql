CREATE TABLE "price_quote_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quote_id" uuid NOT NULL,
	"pax_type" varchar(8) NOT NULL,
	"pax_count" integer NOT NULL,
	"component" varchar(24) NOT NULL,
	"rule_id" uuid,
	"label" varchar(160) NOT NULL,
	"amount_per_pax" numeric(12, 2) NOT NULL,
	"amount_total" numeric(12, 2) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "price_quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"reason" varchar(16) NOT NULL,
	"channel" varchar(8) NOT NULL,
	"agency_id" uuid,
	"currency" varchar(3) NOT NULL,
	"supplier_cost" numeric(12, 2) NOT NULL,
	"markup" numeric(12, 2) NOT NULL,
	"service_fee" numeric(12, 2) NOT NULL,
	"discount" numeric(12, 2) NOT NULL,
	"selling_price" numeric(12, 2) NOT NULL,
	"agency_commission" numeric(12, 2) NOT NULL,
	"platform_revenue" numeric(12, 2) NOT NULL,
	"rules" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_quotes_balance_chk" CHECK ("price_quotes"."selling_price" = "price_quotes"."supplier_cost" + "price_quotes"."markup" + "price_quotes"."service_fee" - "price_quotes"."discount")
);
--> statement-breakpoint
CREATE TABLE "pricing_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text,
	"kind" varchar(24) NOT NULL,
	"calc" varchar(8) NOT NULL,
	"value" numeric(12, 4) NOT NULL,
	"min_amount" numeric(12, 2),
	"max_amount" numeric(12, 2),
	"product_type" varchar(16) NOT NULL,
	"supplier_code" varchar(40),
	"channel" varchar(8),
	"agency_id" uuid,
	"pax_type" varchar(8),
	"origin" varchar(3),
	"destination" varchar(3),
	"valid_from" timestamp with time zone,
	"valid_to" timestamp with time zone,
	"priority" integer DEFAULT 0 NOT NULL,
	"status" varchar(10) DEFAULT 'DRAFT' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"published_by" uuid,
	"published_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pricing_rules_kind_chk" CHECK ("pricing_rules"."kind" in ('SUPPLIER_COMMISSION','MARKUP','SERVICE_FEE','DISCOUNT','AGENCY_COMMISSION')),
	CONSTRAINT "pricing_rules_calc_chk" CHECK ("pricing_rules"."calc" in ('FIXED','PERCENT')),
	CONSTRAINT "pricing_rules_status_chk" CHECK ("pricing_rules"."status" in ('DRAFT','ACTIVE','RETIRED')),
	CONSTRAINT "pricing_rules_value_chk" CHECK ("pricing_rules"."value" >= 0 and ("pricing_rules"."calc" = 'FIXED' or "pricing_rules"."value" <= 100)),
	CONSTRAINT "pricing_rules_caps_chk" CHECK (("pricing_rules"."min_amount" is null or "pricing_rules"."min_amount" >= 0) and ("pricing_rules"."max_amount" is null or "pricing_rules"."max_amount" >= coalesce("pricing_rules"."min_amount", 0))),
	CONSTRAINT "pricing_rules_window_chk" CHECK ("pricing_rules"."valid_from" is null or "pricing_rules"."valid_to" is null or "pricing_rules"."valid_to" > "pricing_rules"."valid_from"),
	CONSTRAINT "pricing_rules_agency_chk" CHECK ("pricing_rules"."agency_id" is null or "pricing_rules"."channel" = 'B2B'),
	CONSTRAINT "pricing_rules_agency_commission_chk" CHECK ("pricing_rules"."kind" <> 'AGENCY_COMMISSION' or "pricing_rules"."channel" = 'B2B')
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "markup_total" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "discount_total" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "agency_commission_total" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "price_quote_lines" ADD CONSTRAINT "price_quote_lines_quote_id_price_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."price_quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_quote_lines" ADD CONSTRAINT "price_quote_lines_rule_id_pricing_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."pricing_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_quotes" ADD CONSTRAINT "price_quotes_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_quotes" ADD CONSTRAINT "price_quotes_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_updated_by_staff_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_published_by_staff_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "price_quote_lines_quote_idx" ON "price_quote_lines" USING btree ("quote_id");--> statement-breakpoint
CREATE INDEX "price_quotes_booking_idx" ON "price_quotes" USING btree ("booking_id","created_at");--> statement-breakpoint
CREATE INDEX "pricing_rules_active_idx" ON "pricing_rules" USING btree ("product_type","status");--> statement-breakpoint
CREATE OR REPLACE FUNCTION yh_forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'P0001';
END;
$$;--> statement-breakpoint
CREATE TRIGGER price_quotes_immutable BEFORE UPDATE OR DELETE ON "price_quotes" FOR EACH ROW EXECUTE FUNCTION yh_forbid_change();--> statement-breakpoint
CREATE TRIGGER price_quote_lines_immutable BEFORE UPDATE OR DELETE ON "price_quote_lines" FOR EACH ROW EXECUTE FUNCTION yh_forbid_change();
