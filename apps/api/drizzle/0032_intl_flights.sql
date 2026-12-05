CREATE TABLE "booking_flight_orders" (
	"booking_id" uuid PRIMARY KEY NOT NULL,
	"supplier" varchar(40) NOT NULL,
	"supplier_offer_id" text NOT NULL,
	"supplier_order_id" varchar(80),
	"validating_carrier" varchar(3) NOT NULL,
	"validating_carrier_name" varchar(100) NOT NULL,
	"fare_brand" varchar(60) NOT NULL,
	"cabin" varchar(16) NOT NULL,
	"slices" jsonb NOT NULL,
	"baggage" jsonb NOT NULL,
	"conditions" jsonb NOT NULL,
	"supplier_currency" varchar(3) NOT NULL,
	"supplier_total" numeric(12, 2) NOT NULL,
	"test_inventory" boolean DEFAULT false NOT NULL,
	"payment_deadline" timestamp with time zone,
	"ticketed_at" timestamp with time zone,
	"void_until" timestamp with time zone,
	"cancellation_reference" varchar(80),
	"supplier_refund" numeric(12, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_flight_orders_cabin_chk" CHECK ("booking_flight_orders"."cabin" in ('ECONOMY','PREMIUM_ECONOMY','BUSINESS','FIRST')),
	CONSTRAINT "booking_flight_orders_total_chk" CHECK ("booking_flight_orders"."supplier_total" > 0)
);
--> statement-breakpoint
ALTER TABLE "booking_segments" ADD COLUMN "arrival_date" date;--> statement-breakpoint
ALTER TABLE "booking_segments" ADD COLUMN "slice_index" integer;--> statement-breakpoint
ALTER TABLE "booking_segments" ADD COLUMN "segment_index" integer;--> statement-breakpoint
ALTER TABLE "booking_flight_orders" ADD CONSTRAINT "booking_flight_orders_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "booking_flight_orders_order_uq" ON "booking_flight_orders" USING btree ("supplier","supplier_order_id");