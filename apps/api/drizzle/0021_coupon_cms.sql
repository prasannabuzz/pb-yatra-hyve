CREATE TABLE "coupon_limits" (
	"id" varchar(16) PRIMARY KEY DEFAULT 'default' NOT NULL,
	"max_percent" numeric(5, 2) NOT NULL,
	"max_discount_per_booking" numeric(12, 2),
	"max_budget" numeric(12, 2),
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coupon_limits_percent_chk" CHECK ("coupon_limits"."max_percent" > 0 and "coupon_limits"."max_percent" <= 100),
	CONSTRAINT "coupon_limits_amounts_chk" CHECK (coalesce("coupon_limits"."max_discount_per_booking", 1) > 0 and coalesce("coupon_limits"."max_budget", 1) > 0)
);
--> statement-breakpoint
ALTER TABLE "coupons" ADD COLUMN "cms_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "coupon_limits" ADD CONSTRAINT "coupon_limits_updated_by_staff_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_cms_entry_id_cms_entries_id_fk" FOREIGN KEY ("cms_entry_id") REFERENCES "public"."cms_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_cms_entry_id_unique" UNIQUE("cms_entry_id");--> statement-breakpoint
ALTER TABLE "coupon_limits" ADD CONSTRAINT "coupon_limits_single_chk" CHECK ("id" = 'default');
