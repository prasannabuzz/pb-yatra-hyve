ALTER TABLE "bookings" ALTER COLUMN "airline_code" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ALTER COLUMN "trip_type" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ALTER COLUMN "nationality" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ALTER COLUMN "adults" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ALTER COLUMN "children" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "product_type" varchar(16) DEFAULT 'FLIGHT' NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "channel" varchar(8) DEFAULT 'B2C' NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "agency_id" uuid;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "agency_user_id" uuid;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_agency_user_id_agency_users_id_fk" FOREIGN KEY ("agency_user_id") REFERENCES "public"."agency_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bookings_product_status_idx" ON "bookings" USING btree ("product_type","status");--> statement-breakpoint
CREATE INDEX "bookings_agency_idx" ON "bookings" USING btree ("agency_id","created_at");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_product_type_chk" CHECK ("bookings"."product_type" in ('FLIGHT','BUS','ESIM'));--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_channel_chk" CHECK (("bookings"."channel" = 'B2C' and "bookings"."agency_id" is null and "bookings"."agency_user_id" is null) or ("bookings"."channel" = 'B2B' and "bookings"."agency_id" is not null));--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_flight_fields_chk" CHECK ("bookings"."product_type" <> 'FLIGHT' or ("bookings"."airline_code" is not null and "bookings"."trip_type" is not null and "bookings"."nationality" is not null and "bookings"."adults" is not null and "bookings"."children" is not null));