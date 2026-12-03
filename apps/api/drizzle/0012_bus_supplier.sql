CREATE TABLE "booking_bus_seats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"passenger_id" uuid NOT NULL,
	"supplier" varchar(40) NOT NULL,
	"supplier_trip_id" text NOT NULL,
	"seat_number" varchar(8) NOT NULL,
	"deck" varchar(5) NOT NULL,
	"age" integer,
	"supplier_fare" numeric(12, 2) NOT NULL,
	"selling_fare" numeric(12, 2) NOT NULL,
	"status" varchar(12) NOT NULL,
	"ticket_number" varchar(40),
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_bus_seats_passenger_id_unique" UNIQUE("passenger_id"),
	CONSTRAINT "booking_bus_seats_status_chk" CHECK ("booking_bus_seats"."status" in ('PENDING','HELD','CONFIRMED','RELEASED','CANCELLED')),
	CONSTRAINT "booking_bus_seats_deck_chk" CHECK ("booking_bus_seats"."deck" in ('LOWER','UPPER'))
);
--> statement-breakpoint
CREATE TABLE "booking_bus_trips" (
	"booking_id" uuid PRIMARY KEY NOT NULL,
	"bus_trip_id" uuid,
	"supplier_trip_id" text NOT NULL,
	"operator_name" varchar(120) NOT NULL,
	"bus_type" varchar(80) NOT NULL,
	"origin" varchar(8) NOT NULL,
	"origin_name" varchar(80) NOT NULL,
	"destination" varchar(8) NOT NULL,
	"destination_name" varchar(80) NOT NULL,
	"departure_date" date NOT NULL,
	"departure_time" varchar(5) NOT NULL,
	"arrival_date" date NOT NULL,
	"arrival_time" varchar(5) NOT NULL,
	"boarding_point" jsonb NOT NULL,
	"dropping_point" jsonb NOT NULL,
	"cancellation_policy" jsonb NOT NULL,
	"hold_reference" varchar(60),
	"trip_snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bus_trips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier" varchar(40) NOT NULL,
	"supplier_trip_id" text NOT NULL,
	"operator_name" varchar(120) NOT NULL,
	"bus_type" varchar(80) NOT NULL,
	"origin" varchar(8) NOT NULL,
	"destination" varchar(8) NOT NULL,
	"departure_date" date NOT NULL,
	"departure_time" varchar(5) NOT NULL,
	"trip" jsonb NOT NULL,
	"pricing" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "booking_bus_seats" ADD CONSTRAINT "booking_bus_seats_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_bus_seats" ADD CONSTRAINT "booking_bus_seats_passenger_id_booking_passengers_id_fk" FOREIGN KEY ("passenger_id") REFERENCES "public"."booking_passengers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_bus_trips" ADD CONSTRAINT "booking_bus_trips_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_bus_trips" ADD CONSTRAINT "booking_bus_trips_bus_trip_id_bus_trips_id_fk" FOREIGN KEY ("bus_trip_id") REFERENCES "public"."bus_trips"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "booking_bus_seats_seat_uq" ON "booking_bus_seats" USING btree ("booking_id","seat_number");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_bus_seats_live_uq" ON "booking_bus_seats" USING btree ("supplier","supplier_trip_id","seat_number") WHERE status in ('PENDING','HELD','CONFIRMED');--> statement-breakpoint
CREATE INDEX "booking_bus_trips_date_idx" ON "booking_bus_trips" USING btree ("departure_date");--> statement-breakpoint
CREATE UNIQUE INDEX "bus_trips_supplier_trip_uq" ON "bus_trips" USING btree ("supplier","supplier_trip_id");--> statement-breakpoint
CREATE INDEX "bus_trips_route_idx" ON "bus_trips" USING btree ("origin","destination","departure_date");