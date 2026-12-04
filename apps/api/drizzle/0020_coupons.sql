CREATE TABLE "coupon_redemptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coupon_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"code" varchar(24) NOT NULL,
	"customer_id" uuid,
	"customer_email" varchar(254) NOT NULL,
	"status" varchar(10) DEFAULT 'RESERVED' NOT NULL,
	"discount" numeric(12, 2) NOT NULL,
	"terms" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"redeemed_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	CONSTRAINT "coupon_redemptions_booking_id_unique" UNIQUE("booking_id"),
	CONSTRAINT "coupon_redemptions_status_chk" CHECK ("coupon_redemptions"."status" in ('RESERVED','REDEEMED','RELEASED')),
	CONSTRAINT "coupon_redemptions_discount_chk" CHECK ("coupon_redemptions"."discount" > 0)
);
--> statement-breakpoint
CREATE TABLE "coupons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(24) NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text,
	"status" varchar(10) DEFAULT 'DRAFT' NOT NULL,
	"calc" varchar(8) NOT NULL,
	"value" numeric(12, 2) NOT NULL,
	"max_discount" numeric(12, 2),
	"min_spend" numeric(12, 2),
	"products" jsonb,
	"supplier_codes" jsonb,
	"origin" varchar(8),
	"destination" varchar(8),
	"audience" varchar(16) DEFAULT 'EVERYONE' NOT NULL,
	"valid_from" timestamp with time zone,
	"valid_to" timestamp with time zone,
	"max_uses" integer,
	"max_uses_per_customer" integer,
	"budget" numeric(12, 2),
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coupons_code_unique" UNIQUE("code"),
	CONSTRAINT "coupons_status_chk" CHECK ("coupons"."status" in ('DRAFT','ACTIVE','PAUSED','RETIRED')),
	CONSTRAINT "coupons_calc_chk" CHECK ("coupons"."calc" in ('FIXED','PERCENT')),
	CONSTRAINT "coupons_audience_chk" CHECK ("coupons"."audience" in ('EVERYONE','SIGNED_IN','FIRST_BOOKING')),
	CONSTRAINT "coupons_value_chk" CHECK ("coupons"."value" > 0 and ("coupons"."calc" = 'FIXED' or "coupons"."value" <= 100)),
	CONSTRAINT "coupons_limits_chk" CHECK (coalesce("coupons"."max_uses", 1) > 0 and coalesce("coupons"."max_uses_per_customer", 1) > 0 and coalesce("coupons"."budget", 1) > 0 and coalesce("coupons"."max_discount", 1) > 0 and coalesce("coupons"."min_spend", 0) >= 0),
	CONSTRAINT "coupons_window_chk" CHECK ("coupons"."valid_from" is null or "coupons"."valid_to" is null or "coupons"."valid_to" > "coupons"."valid_from")
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "coupon_code" varchar(24);--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "coupon_discount_total" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "price_quotes" ADD COLUMN "coupon_code" varchar(24);--> statement-breakpoint
ALTER TABLE "price_quotes" ADD COLUMN "coupon_discount" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_coupon_id_coupons_id_fk" FOREIGN KEY ("coupon_id") REFERENCES "public"."coupons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_customer_id_users_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_updated_by_staff_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "coupon_redemptions_coupon_idx" ON "coupon_redemptions" USING btree ("coupon_id","status");--> statement-breakpoint
CREATE INDEX "coupon_redemptions_customer_idx" ON "coupon_redemptions" USING btree ("coupon_id","customer_email");--> statement-breakpoint
CREATE INDEX "coupons_status_idx" ON "coupons" USING btree ("status");--> statement-breakpoint
-- A coupon's discount is part of the booking's (and quote's) total discount, never more.
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_coupon_discount_chk" CHECK ("coupon_discount_total" >= 0 AND "coupon_discount_total" <= "discount_total");--> statement-breakpoint
ALTER TABLE "price_quotes" ADD CONSTRAINT "price_quotes_coupon_discount_chk" CHECK ("coupon_discount" >= 0 AND "coupon_discount" <= "discount");
