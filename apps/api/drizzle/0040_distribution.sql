CREATE TABLE "distribution_agreements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(20) NOT NULL,
	"agency_id" uuid NOT NULL,
	"status" varchar(10) DEFAULT 'DRAFT' NOT NULL,
	"rates" jsonb NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"notes" varchar(1000),
	"status_reason" varchar(500),
	"created_by" uuid,
	"updated_by" uuid,
	"activated_by" uuid,
	"activated_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "distribution_agreements_status_chk" CHECK ("distribution_agreements"."status" in ('DRAFT','ACTIVE','SUSPENDED','ENDED')),
	CONSTRAINT "distribution_agreements_dates_chk" CHECK ("distribution_agreements"."valid_to" is null or "distribution_agreements"."valid_to" >= "distribution_agreements"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "distribution_rental_allotments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_id" uuid NOT NULL,
	"fleet_id" uuid NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"vehicles" integer NOT NULL,
	"release_days" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "distribution_rental_allotments_chk" CHECK ("distribution_rental_allotments"."vehicles" between 1 and 200 and "distribution_rental_allotments"."release_days" between 0 and 120 and "distribution_rental_allotments"."end_date" >= "distribution_rental_allotments"."start_date")
);
--> statement-breakpoint
CREATE TABLE "distribution_tour_allotments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_id" uuid NOT NULL,
	"departure_id" uuid NOT NULL,
	"places" integer NOT NULL,
	"release_days" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "distribution_tour_allotments_chk" CHECK ("distribution_tour_allotments"."places" between 1 and 500 and "distribution_tour_allotments"."release_days" between 0 and 120)
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "distribution_agreement_id" uuid;--> statement-breakpoint
ALTER TABLE "rental_allocations" ADD COLUMN "agency_id" uuid;--> statement-breakpoint
ALTER TABLE "tour_allocations" ADD COLUMN "agency_id" uuid;--> statement-breakpoint
ALTER TABLE "distribution_agreements" ADD CONSTRAINT "distribution_agreements_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "distribution_agreements" ADD CONSTRAINT "distribution_agreements_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "distribution_agreements" ADD CONSTRAINT "distribution_agreements_updated_by_staff_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "distribution_agreements" ADD CONSTRAINT "distribution_agreements_activated_by_staff_users_id_fk" FOREIGN KEY ("activated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "distribution_rental_allotments" ADD CONSTRAINT "distribution_rental_allotments_agreement_id_distribution_agreements_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "public"."distribution_agreements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "distribution_rental_allotments" ADD CONSTRAINT "distribution_rental_allotments_fleet_id_rental_fleet_id_fk" FOREIGN KEY ("fleet_id") REFERENCES "public"."rental_fleet"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "distribution_rental_allotments" ADD CONSTRAINT "distribution_rental_allotments_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "distribution_tour_allotments" ADD CONSTRAINT "distribution_tour_allotments_agreement_id_distribution_agreements_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "public"."distribution_agreements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "distribution_tour_allotments" ADD CONSTRAINT "distribution_tour_allotments_departure_id_tour_departures_id_fk" FOREIGN KEY ("departure_id") REFERENCES "public"."tour_departures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "distribution_tour_allotments" ADD CONSTRAINT "distribution_tour_allotments_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "distribution_agreements_code_uq" ON "distribution_agreements" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "distribution_agreements_open_uq" ON "distribution_agreements" USING btree ("agency_id") WHERE "distribution_agreements"."status" <> 'ENDED';--> statement-breakpoint
CREATE INDEX "distribution_rental_allotments_fleet_idx" ON "distribution_rental_allotments" USING btree ("fleet_id","start_date");--> statement-breakpoint
CREATE UNIQUE INDEX "distribution_tour_allotments_uq" ON "distribution_tour_allotments" USING btree ("agreement_id","departure_id");--> statement-breakpoint
CREATE INDEX "distribution_tour_allotments_departure_idx" ON "distribution_tour_allotments" USING btree ("departure_id");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_distribution_agreement_id_distribution_agreements_id_fk" FOREIGN KEY ("distribution_agreement_id") REFERENCES "public"."distribution_agreements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rental_allocations" ADD CONSTRAINT "rental_allocations_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tour_allocations" ADD CONSTRAINT "tour_allocations_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;