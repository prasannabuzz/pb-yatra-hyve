CREATE TABLE "booking_insurance" (
	"booking_id" uuid PRIMARY KEY NOT NULL,
	"supplier" varchar(40) NOT NULL,
	"insurer_name" varchar(120) NOT NULL,
	"plan_code" varchar(40) NOT NULL,
	"plan_name" varchar(120) NOT NULL,
	"tier" varchar(12) NOT NULL,
	"zone" varchar(20) NOT NULL,
	"countries" jsonb NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"days" integer NOT NULL,
	"quote_key" text NOT NULL,
	"options" jsonb NOT NULL,
	"covers" jsonb NOT NULL,
	"excess" jsonb,
	"premiums" jsonb NOT NULL,
	"free_look_days" integer NOT NULL,
	"wording_url" text,
	"supplier_currency" varchar(3) NOT NULL,
	"supplier_total" numeric(12, 2) NOT NULL,
	"test_inventory" boolean DEFAULT false NOT NULL,
	"linked_booking_id" uuid,
	"policy_number" varchar(60),
	"certificate_url" text,
	"issued_at" timestamp with time zone,
	"free_look_until" date,
	"cancellation_reference" varchar(80),
	"supplier_refund" numeric(12, 2),
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_insurance_zone_chk" CHECK ("booking_insurance"."zone" in ('NEPAL','ASIA','WORLDWIDE_EXCL_US','WORLDWIDE')),
	CONSTRAINT "booking_insurance_tier_chk" CHECK ("booking_insurance"."tier" in ('ESSENTIAL','STANDARD','PREMIUM')),
	CONSTRAINT "booking_insurance_dates_chk" CHECK ("booking_insurance"."end_date" >= "booking_insurance"."start_date" and "booking_insurance"."days" between 1 and 180),
	CONSTRAINT "booking_insurance_total_chk" CHECK ("booking_insurance"."supplier_total" > 0)
);
--> statement-breakpoint
CREATE TABLE "insurance_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier" varchar(40) NOT NULL,
	"channel" varchar(3) NOT NULL,
	"agency_id" uuid,
	"query" jsonb NOT NULL,
	"zone" varchar(20) NOT NULL,
	"plan" jsonb NOT NULL,
	"view" jsonb NOT NULL,
	"pricing" jsonb NOT NULL,
	"fx" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insurance_offers_channel_chk" CHECK ("insurance_offers"."channel" in ('B2C','B2B'))
);
--> statement-breakpoint
ALTER TABLE "booking_insurance" ADD CONSTRAINT "booking_insurance_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_insurance" ADD CONSTRAINT "booking_insurance_linked_booking_id_bookings_id_fk" FOREIGN KEY ("linked_booking_id") REFERENCES "public"."bookings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_offers" ADD CONSTRAINT "insurance_offers_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "booking_insurance_policy_uq" ON "booking_insurance" USING btree ("supplier","policy_number");--> statement-breakpoint
CREATE INDEX "booking_insurance_start_idx" ON "booking_insurance" USING btree ("start_date");--> statement-breakpoint
CREATE INDEX "booking_insurance_linked_idx" ON "booking_insurance" USING btree ("linked_booking_id");--> statement-breakpoint
CREATE INDEX "insurance_offers_expires_idx" ON "insurance_offers" USING btree ("expires_at");