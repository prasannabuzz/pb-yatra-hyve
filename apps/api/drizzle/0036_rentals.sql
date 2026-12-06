CREATE TABLE "booking_rentals" (
	"booking_id" uuid PRIMARY KEY NOT NULL,
	"supplier" varchar(40) NOT NULL,
	"offer_key" text NOT NULL,
	"kind" varchar(10) NOT NULL,
	"pickup" varchar(20) NOT NULL,
	"dropoff" varchar(20) NOT NULL,
	"pickup_date" date NOT NULL,
	"pickup_time" varchar(5) NOT NULL,
	"end_date" date NOT NULL,
	"days" integer NOT NULL,
	"distance_km" integer NOT NULL,
	"passengers" integer NOT NULL,
	"bags" integer NOT NULL,
	"partner_name" varchar(120) NOT NULL,
	"partner_phone" varchar(40),
	"category" varchar(10) NOT NULL,
	"vehicle" varchar(120) NOT NULL,
	"seats" integer NOT NULL,
	"vehicle_bags" integer NOT NULL,
	"air_con" boolean NOT NULL,
	"inclusions" jsonb NOT NULL,
	"exclusions" jsonb NOT NULL,
	"driver_terms" jsonb NOT NULL,
	"km_per_day" integer,
	"extra_km_rate" numeric(12, 2),
	"pickup_address" varchar(300) NOT NULL,
	"dropoff_address" varchar(300),
	"flight_number" varchar(10),
	"notes" varchar(500),
	"supplier_currency" varchar(3) NOT NULL,
	"supplier_total" numeric(12, 2) NOT NULL,
	"cancellation" jsonb NOT NULL,
	"test_inventory" boolean DEFAULT false NOT NULL,
	"sample" boolean DEFAULT false NOT NULL,
	"supplier_reference" varchar(60),
	"confirmation" varchar(40),
	"driver_name" varchar(120),
	"driver_phone" varchar(40),
	"vehicle_number" varchar(40),
	"driver_assigned_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"supplier_refund" numeric(12, 2),
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_rentals_kind_chk" CHECK ("booking_rentals"."kind" in ('TRANSFER','HIRE')),
	CONSTRAINT "booking_rentals_category_chk" CHECK ("booking_rentals"."category" in ('SEDAN','SUV','VAN','MINIBUS')),
	CONSTRAINT "booking_rentals_dates_chk" CHECK ("booking_rentals"."end_date" >= "booking_rentals"."pickup_date" and "booking_rentals"."days" between 1 and 30),
	CONSTRAINT "booking_rentals_pax_chk" CHECK ("booking_rentals"."passengers" between 1 and 50),
	CONSTRAINT "booking_rentals_total_chk" CHECK ("booking_rentals"."supplier_total" > 0)
);
--> statement-breakpoint
CREATE TABLE "rental_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fleet_id" uuid NOT NULL,
	"reference" varchar(40) NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"pickup_at" timestamp with time zone NOT NULL,
	"total" numeric(12, 2) NOT NULL,
	"cancel_free_hours" integer NOT NULL,
	"cancel_charge_percent" integer NOT NULL,
	"status" varchar(10) NOT NULL,
	"confirmation" varchar(20) NOT NULL,
	"driver_name" varchar(120),
	"driver_phone" varchar(40),
	"vehicle_number" varchar(40),
	"confirmed_at" timestamp with time zone NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rental_allocations_status_chk" CHECK ("rental_allocations"."status" in ('CONFIRMED','CANCELLED')),
	CONSTRAINT "rental_allocations_dates_chk" CHECK ("rental_allocations"."end_date" >= "rental_allocations"."start_date")
);
--> statement-breakpoint
CREATE TABLE "rental_fleet" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partner_id" uuid NOT NULL,
	"category" varchar(10) NOT NULL,
	"vehicle" varchar(120) NOT NULL,
	"seats" integer NOT NULL,
	"bags" integer NOT NULL,
	"air_con" boolean DEFAULT true NOT NULL,
	"vehicles" integer NOT NULL,
	"day_rate" numeric(12, 2) NOT NULL,
	"km_per_day" integer NOT NULL,
	"extra_km_rate" numeric(12, 2) NOT NULL,
	"per_km_rate" numeric(12, 2) NOT NULL,
	"min_transfer_fare" numeric(12, 2) NOT NULL,
	"night_allowance" numeric(12, 2) DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rental_fleet_category_chk" CHECK ("rental_fleet"."category" in ('SEDAN','SUV','VAN','MINIBUS')),
	CONSTRAINT "rental_fleet_size_chk" CHECK ("rental_fleet"."seats" between 1 and 50 and "rental_fleet"."bags" between 0 and 60 and "rental_fleet"."vehicles" between 0 and 200),
	CONSTRAINT "rental_fleet_rates_chk" CHECK ("rental_fleet"."day_rate" > 0 and "rental_fleet"."per_km_rate" > 0 and "rental_fleet"."min_transfer_fare" > 0 and "rental_fleet"."extra_km_rate" >= 0 and "rental_fleet"."night_allowance" >= 0 and "rental_fleet"."km_per_day" between 0 and 1000)
);
--> statement-breakpoint
CREATE TABLE "rental_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier" varchar(40) NOT NULL,
	"channel" varchar(3) NOT NULL,
	"agency_id" uuid,
	"query" jsonb NOT NULL,
	"offer" jsonb NOT NULL,
	"view" jsonb NOT NULL,
	"pricing" jsonb NOT NULL,
	"fx" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rental_offers_channel_chk" CHECK ("rental_offers"."channel" in ('B2C','B2B'))
);
--> statement-breakpoint
CREATE TABLE "rental_partners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(40) NOT NULL,
	"name" varchar(120) NOT NULL,
	"phone" varchar(40),
	"email" varchar(120),
	"places" jsonb NOT NULL,
	"driver_hours_per_day" integer DEFAULT 10 NOT NULL,
	"driver_note" varchar(300),
	"inclusions" jsonb NOT NULL,
	"exclusions" jsonb NOT NULL,
	"cancel_free_hours" integer NOT NULL,
	"cancel_charge_percent" integer NOT NULL,
	"status" varchar(10) DEFAULT 'ACTIVE' NOT NULL,
	"sample" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rental_partners_status_chk" CHECK ("rental_partners"."status" in ('ACTIVE','INACTIVE')),
	CONSTRAINT "rental_partners_cancel_chk" CHECK ("rental_partners"."cancel_free_hours" between 0 and 720 and "rental_partners"."cancel_charge_percent" between 0 and 100),
	CONSTRAINT "rental_partners_hours_chk" CHECK ("rental_partners"."driver_hours_per_day" between 4 and 16)
);
--> statement-breakpoint
ALTER TABLE "booking_rentals" ADD CONSTRAINT "booking_rentals_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rental_allocations" ADD CONSTRAINT "rental_allocations_fleet_id_rental_fleet_id_fk" FOREIGN KEY ("fleet_id") REFERENCES "public"."rental_fleet"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rental_fleet" ADD CONSTRAINT "rental_fleet_partner_id_rental_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."rental_partners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rental_offers" ADD CONSTRAINT "rental_offers_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "booking_rentals_supplier_ref_uq" ON "booking_rentals" USING btree ("supplier","supplier_reference");--> statement-breakpoint
CREATE INDEX "booking_rentals_pickup_idx" ON "booking_rentals" USING btree ("pickup_date");--> statement-breakpoint
CREATE UNIQUE INDEX "rental_allocations_reference_uq" ON "rental_allocations" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "rental_allocations_confirmation_uq" ON "rental_allocations" USING btree ("confirmation");--> statement-breakpoint
CREATE INDEX "rental_allocations_fleet_idx" ON "rental_allocations" USING btree ("fleet_id","status","start_date");--> statement-breakpoint
CREATE UNIQUE INDEX "rental_fleet_partner_category_uq" ON "rental_fleet" USING btree ("partner_id","category");--> statement-breakpoint
CREATE INDEX "rental_offers_expires_idx" ON "rental_offers" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "rental_partners_code_uq" ON "rental_partners" USING btree ("code");