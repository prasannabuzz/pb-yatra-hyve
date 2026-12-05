CREATE TABLE "exchange_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"currency" varchar(3) NOT NULL,
	"rate" numeric(14, 4) NOT NULL,
	"buffer_percent" numeric(5, 2) NOT NULL,
	"max_age_days" integer NOT NULL,
	"effective_from" timestamp with time zone DEFAULT now() NOT NULL,
	"source" varchar(120) NOT NULL,
	"note" text,
	"set_by" uuid,
	"approved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exchange_rates_rate_chk" CHECK ("exchange_rates"."rate" > 0),
	CONSTRAINT "exchange_rates_buffer_chk" CHECK ("exchange_rates"."buffer_percent" >= 0 and "exchange_rates"."buffer_percent" <= 10),
	CONSTRAINT "exchange_rates_age_chk" CHECK ("exchange_rates"."max_age_days" between 1 and 31),
	CONSTRAINT "exchange_rates_not_npr_chk" CHECK ("exchange_rates"."currency" <> 'NPR')
);
--> statement-breakpoint
CREATE TABLE "product_switches" (
	"offering" varchar(24) PRIMARY KEY NOT NULL,
	"b2c_enabled" boolean DEFAULT true NOT NULL,
	"b2b_enabled" boolean DEFAULT true NOT NULL,
	"note" varchar(300),
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bookings" DROP CONSTRAINT "bookings_product_type_chk";--> statement-breakpoint
ALTER TABLE "booking_passengers" ADD COLUMN "document_type" varchar(16);--> statement-breakpoint
ALTER TABLE "booking_passengers" ADD COLUMN "document_number_encrypted" text;--> statement-breakpoint
ALTER TABLE "booking_passengers" ADD COLUMN "document_number_last4" varchar(4);--> statement-breakpoint
ALTER TABLE "booking_passengers" ADD COLUMN "document_country" varchar(2);--> statement-breakpoint
ALTER TABLE "booking_passengers" ADD COLUMN "document_expiry" date;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "supplier_currency" varchar(3);--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "supplier_amount" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "fx_rate" numeric(14, 4);--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "fx_rate_id" uuid;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "foreign_currency" varchar(3);--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "foreign_amount" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "price_quotes" ADD COLUMN "supplier_currency" varchar(3);--> statement-breakpoint
ALTER TABLE "price_quotes" ADD COLUMN "supplier_amount" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "price_quotes" ADD COLUMN "fx_rate" numeric(14, 4);--> statement-breakpoint
ALTER TABLE "price_quotes" ADD COLUMN "fx_rate_id" uuid;--> statement-breakpoint
ALTER TABLE "supplier_profiles" ADD COLUMN "settlement_currency" varchar(3) DEFAULT 'NPR' NOT NULL;--> statement-breakpoint
ALTER TABLE "exchange_rates" ADD CONSTRAINT "exchange_rates_set_by_staff_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_rates" ADD CONSTRAINT "exchange_rates_approved_by_staff_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_switches" ADD CONSTRAINT "product_switches_updated_by_staff_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "exchange_rates_currency_idx" ON "exchange_rates" USING btree ("currency","effective_from");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_fx_rate_id_exchange_rates_id_fk" FOREIGN KEY ("fx_rate_id") REFERENCES "public"."exchange_rates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_quotes" ADD CONSTRAINT "price_quotes_fx_rate_id_exchange_rates_id_fk" FOREIGN KEY ("fx_rate_id") REFERENCES "public"."exchange_rates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_fx_chk" CHECK (("bookings"."supplier_currency" is null and "bookings"."supplier_amount" is null and "bookings"."fx_rate" is null) or ("bookings"."supplier_currency" is not null and "bookings"."supplier_amount" is not null and "bookings"."fx_rate" is not null and "bookings"."fx_rate" > 0));--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_product_type_chk" CHECK ("bookings"."product_type" in ('FLIGHT','BUS','ESIM','HOTEL','TOUR','INSURANCE','RENTAL'));--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_foreign_chk" CHECK (("ledger_entries"."foreign_currency" is null) = ("ledger_entries"."foreign_amount" is null));--> statement-breakpoint
-- Exchange rates are history: a new rate is a new row (6.1).
CREATE TRIGGER exchange_rates_immutable BEFORE UPDATE OR DELETE ON "exchange_rates" FOR EACH ROW EXECUTE FUNCTION yh_forbid_change();
