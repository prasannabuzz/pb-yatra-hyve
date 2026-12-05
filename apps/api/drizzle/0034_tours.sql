CREATE TABLE "booking_tours" (
	"booking_id" uuid PRIMARY KEY NOT NULL,
	"supplier" varchar(40) NOT NULL,
	"package_id" uuid NOT NULL,
	"departure_id" uuid NOT NULL,
	"package_code" varchar(40) NOT NULL,
	"slug" varchar(120) NOT NULL,
	"title" varchar(160) NOT NULL,
	"category" varchar(12) NOT NULL,
	"destination" varchar(80) NOT NULL,
	"operator_name" varchar(120) NOT NULL,
	"operator_phone" varchar(40),
	"meeting_point" varchar(300) NOT NULL,
	"departure_date" date NOT NULL,
	"start_time" varchar(5) NOT NULL,
	"end_date" date NOT NULL,
	"duration_days" integer NOT NULL,
	"duration_hours" integer,
	"adults" integer NOT NULL,
	"children" integer NOT NULL,
	"guide" boolean DEFAULT false NOT NULL,
	"adult_price" numeric(12, 2) NOT NULL,
	"child_price" numeric(12, 2),
	"guide_price" numeric(12, 2),
	"group_price_applied" boolean DEFAULT false NOT NULL,
	"supplier_total" numeric(12, 2) NOT NULL,
	"travellers" jsonb NOT NULL,
	"inclusions" jsonb NOT NULL,
	"itinerary" jsonb NOT NULL,
	"cancel_free_days" integer NOT NULL,
	"cancel_charge_percent" integer NOT NULL,
	"sample" boolean DEFAULT false NOT NULL,
	"allocation_reference" varchar(40),
	"confirmation" varchar(20),
	"confirmed_at" timestamp with time zone,
	"supplier_charge" numeric(12, 2),
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_tours_travellers_chk" CHECK ("booking_tours"."adults" >= 1 and "booking_tours"."children" >= 0 and "booking_tours"."adults" + "booking_tours"."children" <= 12)
);
--> statement-breakpoint
CREATE TABLE "tour_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"departure_id" uuid NOT NULL,
	"reference" varchar(40) NOT NULL,
	"places" integer NOT NULL,
	"status" varchar(10) NOT NULL,
	"held_until" timestamp with time zone,
	"confirmation" varchar(20),
	"confirmed_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tour_allocations_status_chk" CHECK ("tour_allocations"."status" in ('HELD','CONFIRMED','RELEASED','CANCELLED')),
	CONSTRAINT "tour_allocations_places_chk" CHECK ("tour_allocations"."places" between 1 and 50)
);
--> statement-breakpoint
CREATE TABLE "tour_departures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"package_id" uuid NOT NULL,
	"departure_date" date NOT NULL,
	"start_time" varchar(5) NOT NULL,
	"capacity" integer NOT NULL,
	"adult_price" numeric(12, 2) NOT NULL,
	"child_price" numeric(12, 2),
	"group_min_size" integer,
	"group_adult_price" numeric(12, 2),
	"status" varchar(10) DEFAULT 'OPEN' NOT NULL,
	"note" varchar(300),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tour_departures_status_chk" CHECK ("tour_departures"."status" in ('OPEN','CLOSED','CANCELLED')),
	CONSTRAINT "tour_departures_capacity_chk" CHECK ("tour_departures"."capacity" between 1 and 500),
	CONSTRAINT "tour_departures_price_chk" CHECK ("tour_departures"."adult_price" > 0 and ("tour_departures"."child_price" is null or "tour_departures"."child_price" >= 0)),
	CONSTRAINT "tour_departures_group_chk" CHECK (("tour_departures"."group_min_size" is null) = ("tour_departures"."group_adult_price" is null) and ("tour_departures"."group_min_size" is null or "tour_departures"."group_min_size" >= 2))
);
--> statement-breakpoint
CREATE TABLE "tour_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(40) NOT NULL,
	"slug" varchar(120) NOT NULL,
	"title" varchar(160) NOT NULL,
	"category" varchar(12) NOT NULL,
	"destination" varchar(80) NOT NULL,
	"region" varchar(80),
	"country" varchar(2) DEFAULT 'NP' NOT NULL,
	"duration_days" integer NOT NULL,
	"duration_hours" integer,
	"difficulty" varchar(12),
	"summary" varchar(400) NOT NULL,
	"operator_kind" varchar(8) NOT NULL,
	"operator_name" varchar(120) NOT NULL,
	"operator_phone" varchar(40),
	"operator_email" varchar(120),
	"meeting_point" varchar(300) NOT NULL,
	"start_time" varchar(5) NOT NULL,
	"min_age" integer DEFAULT 0 NOT NULL,
	"max_travellers" integer DEFAULT 12 NOT NULL,
	"itinerary" jsonb NOT NULL,
	"inclusions" jsonb NOT NULL,
	"exclusions" jsonb NOT NULL,
	"guide_available" boolean DEFAULT false NOT NULL,
	"guide_price" numeric(12, 2),
	"guide_note" varchar(300),
	"cancel_free_days" integer NOT NULL,
	"cancel_charge_percent" integer NOT NULL,
	"status" varchar(10) DEFAULT 'DRAFT' NOT NULL,
	"sample" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tour_packages_category_chk" CHECK ("tour_packages"."category" in ('TOUR','TREK','ADVENTURE','EXPERIENCE')),
	CONSTRAINT "tour_packages_status_chk" CHECK ("tour_packages"."status" in ('DRAFT','PUBLISHED','ARCHIVED')),
	CONSTRAINT "tour_packages_operator_chk" CHECK ("tour_packages"."operator_kind" in ('OWN','PARTNER')),
	CONSTRAINT "tour_packages_duration_chk" CHECK ("tour_packages"."duration_days" between 1 and 60 and ("tour_packages"."duration_hours" is null or "tour_packages"."duration_hours" between 1 and 24)),
	CONSTRAINT "tour_packages_cancel_chk" CHECK ("tour_packages"."cancel_free_days" between 0 and 90 and "tour_packages"."cancel_charge_percent" between 0 and 100),
	CONSTRAINT "tour_packages_travellers_chk" CHECK ("tour_packages"."max_travellers" between 1 and 12 and "tour_packages"."min_age" between 0 and 80)
);
--> statement-breakpoint
ALTER TABLE "booking_tours" ADD CONSTRAINT "booking_tours_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tour_allocations" ADD CONSTRAINT "tour_allocations_departure_id_tour_departures_id_fk" FOREIGN KEY ("departure_id") REFERENCES "public"."tour_departures"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tour_departures" ADD CONSTRAINT "tour_departures_package_id_tour_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."tour_packages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_tours_departure_idx" ON "booking_tours" USING btree ("departure_id");--> statement-breakpoint
CREATE INDEX "booking_tours_date_idx" ON "booking_tours" USING btree ("departure_date");--> statement-breakpoint
CREATE UNIQUE INDEX "tour_allocations_reference_uq" ON "tour_allocations" USING btree ("reference");--> statement-breakpoint
CREATE INDEX "tour_allocations_departure_idx" ON "tour_allocations" USING btree ("departure_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "tour_departures_slot_uq" ON "tour_departures" USING btree ("package_id","departure_date","start_time");--> statement-breakpoint
CREATE INDEX "tour_departures_date_idx" ON "tour_departures" USING btree ("departure_date");--> statement-breakpoint
CREATE UNIQUE INDEX "tour_packages_code_uq" ON "tour_packages" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "tour_packages_slug_uq" ON "tour_packages" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "tour_packages_status_idx" ON "tour_packages" USING btree ("status");