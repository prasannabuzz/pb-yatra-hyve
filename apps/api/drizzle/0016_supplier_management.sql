CREATE TABLE "supplier_agreements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier_id" uuid NOT NULL,
	"reference" varchar(60) NOT NULL,
	"calc" varchar(8) NOT NULL,
	"value" numeric(12, 4) NOT NULL,
	"cap_per_pax" numeric(12, 2),
	"pax_type" varchar(8),
	"valid_from" date NOT NULL,
	"valid_to" date,
	"notes" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_agreements_calc_chk" CHECK ("supplier_agreements"."calc" in ('FIXED','PERCENT')),
	CONSTRAINT "supplier_agreements_value_chk" CHECK ("supplier_agreements"."value" >= 0 and ("supplier_agreements"."calc" = 'FIXED' or "supplier_agreements"."value" <= 100)),
	CONSTRAINT "supplier_agreements_dates_chk" CHECK ("supplier_agreements"."valid_to" is null or "supplier_agreements"."valid_to" >= "supplier_agreements"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "supplier_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier_id" uuid NOT NULL,
	"name" varchar(120) NOT NULL,
	"role" varchar(16) NOT NULL,
	"email" varchar(254),
	"phone" varchar(20),
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_contacts_role_chk" CHECK ("supplier_contacts"."role" in ('ACCOUNT_MANAGER','OPERATIONS','FINANCE','TECHNICAL','ESCALATION'))
);
--> statement-breakpoint
CREATE TABLE "supplier_profiles" (
	"supplier_id" uuid PRIMARY KEY NOT NULL,
	"legal_name" varchar(160),
	"trade_name" varchar(120),
	"registration_number" varchar(40),
	"tax_number" varchar(20),
	"country" varchar(2) DEFAULT 'NP' NOT NULL,
	"address" text,
	"website" varchar(200),
	"verification_status" varchar(10) DEFAULT 'PENDING' NOT NULL,
	"verification_note" text,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"settlement_model" varchar(16),
	"settlement_cycle" varchar(12),
	"payment_terms_days" integer,
	"credit_limit" numeric(12, 2),
	"settlement_notes" text,
	"notes" text,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_profiles_verification_chk" CHECK ("supplier_profiles"."verification_status" in ('PENDING','VERIFIED','SUSPENDED')),
	CONSTRAINT "supplier_profiles_model_chk" CHECK ("supplier_profiles"."settlement_model" is null or "supplier_profiles"."settlement_model" in ('PREPAID_DEPOSIT','CREDIT','PAY_PER_BOOKING')),
	CONSTRAINT "supplier_profiles_cycle_chk" CHECK ("supplier_profiles"."settlement_cycle" is null or "supplier_profiles"."settlement_cycle" in ('DAILY','WEEKLY','FORTNIGHTLY','MONTHLY'))
);
--> statement-breakpoint
CREATE TABLE "supplier_route_pauses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier_id" uuid NOT NULL,
	"origin" varchar(8) NOT NULL,
	"destination" varchar(8) NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "supplier_agreements" ADD CONSTRAINT "supplier_agreements_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_agreements" ADD CONSTRAINT "supplier_agreements_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_contacts" ADD CONSTRAINT "supplier_contacts_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_profiles" ADD CONSTRAINT "supplier_profiles_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_profiles" ADD CONSTRAINT "supplier_profiles_verified_by_staff_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_profiles" ADD CONSTRAINT "supplier_profiles_updated_by_staff_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_route_pauses" ADD CONSTRAINT "supplier_route_pauses_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_route_pauses" ADD CONSTRAINT "supplier_route_pauses_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_agreements_supplier_idx" ON "supplier_agreements" USING btree ("supplier_id","valid_from");--> statement-breakpoint
CREATE INDEX "supplier_contacts_supplier_idx" ON "supplier_contacts" USING btree ("supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_route_pauses_uq" ON "supplier_route_pauses" USING btree ("supplier_id","origin","destination");