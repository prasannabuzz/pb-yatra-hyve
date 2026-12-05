CREATE TABLE "booking_hotels" (
	"booking_id" uuid PRIMARY KEY NOT NULL,
	"supplier" varchar(40) NOT NULL,
	"supplier_hotel_id" varchar(80) NOT NULL,
	"hotel_name" varchar(200) NOT NULL,
	"stars" integer NOT NULL,
	"address" varchar(300) NOT NULL,
	"city" varchar(120) NOT NULL,
	"country" varchar(2) NOT NULL,
	"destination" varchar(20) NOT NULL,
	"phone" varchar(40),
	"photo" text,
	"check_in" date NOT NULL,
	"check_out" date NOT NULL,
	"nights" integer NOT NULL,
	"check_in_from" varchar(5) NOT NULL,
	"check_out_until" varchar(5) NOT NULL,
	"room_name" varchar(120) NOT NULL,
	"beds" varchar(120),
	"board" varchar(20) NOT NULL,
	"rate_key" text NOT NULL,
	"refundable" boolean NOT NULL,
	"rooms" jsonb NOT NULL,
	"cancellation" jsonb NOT NULL,
	"pay_at_hotel" jsonb,
	"special_requests" varchar(500),
	"nationality" varchar(2) NOT NULL,
	"supplier_currency" varchar(3) NOT NULL,
	"supplier_total" numeric(12, 2) NOT NULL,
	"test_inventory" boolean DEFAULT false NOT NULL,
	"hotel_snapshot" jsonb NOT NULL,
	"supplier_booking_id" varchar(80),
	"hotel_confirmation" varchar(80),
	"confirmed_at" timestamp with time zone,
	"cancellation_reference" varchar(80),
	"supplier_charge" numeric(12, 2),
	"supplier_refund" numeric(12, 2),
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_hotels_board_chk" CHECK ("booking_hotels"."board" in ('ROOM_ONLY','BED_AND_BREAKFAST','HALF_BOARD','FULL_BOARD','ALL_INCLUSIVE')),
	CONSTRAINT "booking_hotels_nights_chk" CHECK ("booking_hotels"."nights" between 1 and 30 and "booking_hotels"."check_out" > "booking_hotels"."check_in"),
	CONSTRAINT "booking_hotels_total_chk" CHECK ("booking_hotels"."supplier_total" > 0),
	CONSTRAINT "booking_hotels_stars_chk" CHECK ("booking_hotels"."stars" between 0 and 5)
);
--> statement-breakpoint
CREATE TABLE "hotel_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier" varchar(40) NOT NULL,
	"supplier_hotel_id" varchar(80) NOT NULL,
	"channel" varchar(3) NOT NULL,
	"agency_id" uuid,
	"query" jsonb NOT NULL,
	"hotel" jsonb NOT NULL,
	"rate" jsonb NOT NULL,
	"view" jsonb NOT NULL,
	"pricing" jsonb NOT NULL,
	"fx" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hotel_offers_channel_chk" CHECK ("hotel_offers"."channel" in ('B2C','B2B'))
);
--> statement-breakpoint
ALTER TABLE "booking_hotels" ADD CONSTRAINT "booking_hotels_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hotel_offers" ADD CONSTRAINT "hotel_offers_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "booking_hotels_supplier_booking_uq" ON "booking_hotels" USING btree ("supplier","supplier_booking_id");--> statement-breakpoint
CREATE INDEX "booking_hotels_check_in_idx" ON "booking_hotels" USING btree ("check_in");--> statement-breakpoint
CREATE INDEX "hotel_offers_expires_idx" ON "hotel_offers" USING btree ("expires_at");