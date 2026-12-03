CREATE TABLE "payment_gateway_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"gateway" varchar(20) NOT NULL,
	"channel" varchar(3) NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 100 NOT NULL,
	"label" varchar(60),
	"min_amount" numeric(12, 2),
	"max_amount" numeric(12, 2),
	"min_hold_minutes" integer,
	"instructions" text,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_gateway_configs_channel_chk" CHECK ("payment_gateway_configs"."channel" in ('B2C','B2B')),
	CONSTRAINT "payment_gateway_configs_amounts_chk" CHECK (("payment_gateway_configs"."min_amount" is null or "payment_gateway_configs"."min_amount" >= 0) and ("payment_gateway_configs"."max_amount" is null or "payment_gateway_configs"."min_amount" is null or "payment_gateway_configs"."max_amount" >= "payment_gateway_configs"."min_amount")),
	CONSTRAINT "payment_gateway_configs_hold_chk" CHECK ("payment_gateway_configs"."min_hold_minutes" is null or "payment_gateway_configs"."min_hold_minutes" between 0 and 10080)
);
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "deposit_reported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "deposit_date" date;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "deposit_note" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "decided_by" uuid;--> statement-breakpoint
ALTER TABLE "payment_gateway_configs" ADD CONSTRAINT "payment_gateway_configs_updated_by_staff_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_gateway_configs_uq" ON "payment_gateway_configs" USING btree ("gateway","channel");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_decided_by_staff_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;