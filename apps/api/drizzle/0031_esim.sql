CREATE TABLE "booking_esim_sims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"iccid" varchar(32) NOT NULL,
	"secrets_encrypted" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "booking_esims" (
	"booking_id" uuid PRIMARY KEY NOT NULL,
	"package_id" uuid,
	"supplier_package_id" varchar(160) NOT NULL,
	"package_title" varchar(200) NOT NULL,
	"kind" varchar(10) NOT NULL,
	"destination" varchar(60) NOT NULL,
	"destination_name" varchar(120) NOT NULL,
	"countries" jsonb NOT NULL,
	"operator_name" varchar(120) NOT NULL,
	"data_label" varchar(40) NOT NULL,
	"unlimited" boolean DEFAULT false NOT NULL,
	"validity_days" integer NOT NULL,
	"quantity" integer NOT NULL,
	"unit_supplier_price" numeric(12, 4) NOT NULL,
	"supplier_currency" varchar(3) NOT NULL,
	"package_snapshot" jsonb NOT NULL,
	"supplier_order_id" varchar(60),
	"supplier_order_code" varchar(60),
	"supplier_charged" numeric(12, 4),
	"delivery_attempts" integer DEFAULT 0 NOT NULL,
	"delivered_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"installation" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_esims_quantity_chk" CHECK ("booking_esims"."quantity" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "esim_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier" varchar(40) NOT NULL,
	"supplier_package_id" varchar(160) NOT NULL,
	"title" varchar(200) NOT NULL,
	"kind" varchar(10) NOT NULL,
	"destination" varchar(60) NOT NULL,
	"destination_name" varchar(120) NOT NULL,
	"countries" jsonb NOT NULL,
	"operator_name" varchar(120) NOT NULL,
	"data_mb" integer,
	"unlimited" boolean DEFAULT false NOT NULL,
	"data_label" varchar(40) NOT NULL,
	"validity_days" integer NOT NULL,
	"voice_minutes" integer,
	"sms" integer,
	"networks" jsonb NOT NULL,
	"fair_usage" text,
	"kyc" boolean DEFAULT false NOT NULL,
	"rechargeable" boolean DEFAULT false NOT NULL,
	"supplier_currency" varchar(3) NOT NULL,
	"supplier_price" numeric(12, 4) NOT NULL,
	"retail_price" numeric(12, 4),
	"active" boolean DEFAULT true NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"hidden_reason" text,
	"hidden_by" uuid,
	"hidden_at" timestamp with time zone,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "esim_packages_kind_chk" CHECK ("esim_packages"."kind" in ('LOCAL','REGIONAL','GLOBAL')),
	CONSTRAINT "esim_packages_price_chk" CHECK ("esim_packages"."supplier_price" > 0 and "esim_packages"."validity_days" > 0)
);
--> statement-breakpoint
CREATE TABLE "esim_sync_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier" varchar(40) NOT NULL,
	"status" varchar(10) DEFAULT 'RUNNING' NOT NULL,
	"added" integer DEFAULT 0 NOT NULL,
	"updated" integer DEFAULT 0 NOT NULL,
	"removed" integer DEFAULT 0 NOT NULL,
	"price_changes" integer DEFAULT 0 NOT NULL,
	"dropped" integer DEFAULT 0 NOT NULL,
	"error" text,
	"triggered_by" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "booking_esim_sims" ADD CONSTRAINT "booking_esim_sims_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_esims" ADD CONSTRAINT "booking_esims_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_esims" ADD CONSTRAINT "booking_esims_package_id_esim_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."esim_packages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "esim_packages" ADD CONSTRAINT "esim_packages_hidden_by_staff_users_id_fk" FOREIGN KEY ("hidden_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "esim_sync_runs" ADD CONSTRAINT "esim_sync_runs_triggered_by_staff_users_id_fk" FOREIGN KEY ("triggered_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "booking_esim_sims_iccid_uq" ON "booking_esim_sims" USING btree ("iccid");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_esim_sims_position_uq" ON "booking_esim_sims" USING btree ("booking_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "esim_packages_supplier_pkg_uq" ON "esim_packages" USING btree ("supplier","supplier_package_id");--> statement-breakpoint
CREATE INDEX "esim_packages_destination_idx" ON "esim_packages" USING btree ("destination");--> statement-breakpoint
CREATE INDEX "esim_sync_runs_supplier_idx" ON "esim_sync_runs" USING btree ("supplier","started_at");