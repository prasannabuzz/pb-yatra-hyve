CREATE TABLE "corporate_cost_centres" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(80) NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "corporate_departments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" varchar(80) NOT NULL,
	"approver_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "corporate_employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_code" varchar(30),
	"title" varchar(8) NOT NULL,
	"first_name" varchar(40) NOT NULL,
	"last_name" varchar(40) NOT NULL,
	"gender" varchar(6) NOT NULL,
	"date_of_birth" date,
	"nationality" varchar(2) NOT NULL,
	"email" varchar(254),
	"phone" varchar(20),
	"department_id" uuid,
	"cost_centre_id" uuid,
	"policy_id" uuid,
	"document_type" varchar(12),
	"document_number_encrypted" text,
	"document_number_last4" varchar(4),
	"document_country" varchar(2),
	"document_expiry" date,
	"active" boolean DEFAULT true NOT NULL,
	"last_travelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "corporate_employees_gender_chk" CHECK ("corporate_employees"."gender" in ('MALE','FEMALE'))
);
--> statement-breakpoint
CREATE TABLE "corporate_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"period" varchar(7) NOT NULL,
	"number" varchar(30) NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"due_date" date NOT NULL,
	"total" numeric(12, 2) NOT NULL,
	"lines" jsonb NOT NULL,
	"created_by" uuid,
	CONSTRAINT "corporate_invoices_number_unique" UNIQUE("number")
);
--> statement-breakpoint
CREATE TABLE "corporate_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" varchar(80) NOT NULL,
	"description" text,
	"products" text[] NOT NULL,
	"max_cabin" varchar(16),
	"max_hotel_stars" integer,
	"price_caps" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"min_lead_days" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "corporate_policies_stars_chk" CHECK ("corporate_policies"."max_hotel_stars" is null or "corporate_policies"."max_hotel_stars" between 1 and 5),
	CONSTRAINT "corporate_policies_lead_chk" CHECK ("corporate_policies"."min_lead_days" is null or "corporate_policies"."min_lead_days" between 0 and 365)
);
--> statement-breakpoint
CREATE TABLE "corporate_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"purposes" text[] DEFAULT '{}'::text[] NOT NULL,
	"require_purpose" boolean DEFAULT true NOT NULL,
	"require_cost_centre" boolean DEFAULT false NOT NULL,
	"default_policy_id" uuid,
	"approval_levels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"payment_terms_days" integer DEFAULT 15 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "corporate_trip_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"level" integer NOT NULL,
	"approved" boolean NOT NULL,
	"decided_by" uuid NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "corporate_trips" (
	"booking_id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_ids" uuid[] NOT NULL,
	"cost_centre_id" uuid,
	"purpose" varchar(120),
	"policy_id" uuid,
	"travel_date" date,
	"violations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" varchar(14) NOT NULL,
	"reason" text,
	"current_level" integer,
	"booked_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "corporate_trips_status_chk" CHECK ("corporate_trips"."status" in ('IN_POLICY','REASON_NEEDED','PENDING','APPROVED','DECLINED'))
);
--> statement-breakpoint
ALTER TABLE "agencies" ADD COLUMN "account_type" varchar(10) DEFAULT 'AGENCY' NOT NULL;--> statement-breakpoint
ALTER TABLE "corporate_cost_centres" ADD CONSTRAINT "corporate_cost_centres_company_id_agencies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_departments" ADD CONSTRAINT "corporate_departments_company_id_agencies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_departments" ADD CONSTRAINT "corporate_departments_approver_id_agency_users_id_fk" FOREIGN KEY ("approver_id") REFERENCES "public"."agency_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_employees" ADD CONSTRAINT "corporate_employees_company_id_agencies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_employees" ADD CONSTRAINT "corporate_employees_department_id_corporate_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."corporate_departments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_employees" ADD CONSTRAINT "corporate_employees_cost_centre_id_corporate_cost_centres_id_fk" FOREIGN KEY ("cost_centre_id") REFERENCES "public"."corporate_cost_centres"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_employees" ADD CONSTRAINT "corporate_employees_policy_id_corporate_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."corporate_policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_invoices" ADD CONSTRAINT "corporate_invoices_company_id_agencies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_invoices" ADD CONSTRAINT "corporate_invoices_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_policies" ADD CONSTRAINT "corporate_policies_company_id_agencies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_settings" ADD CONSTRAINT "corporate_settings_company_id_agencies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_settings" ADD CONSTRAINT "corporate_settings_default_policy_id_corporate_policies_id_fk" FOREIGN KEY ("default_policy_id") REFERENCES "public"."corporate_policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_trip_decisions" ADD CONSTRAINT "corporate_trip_decisions_booking_id_corporate_trips_booking_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."corporate_trips"("booking_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_trip_decisions" ADD CONSTRAINT "corporate_trip_decisions_decided_by_agency_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."agency_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_trips" ADD CONSTRAINT "corporate_trips_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_trips" ADD CONSTRAINT "corporate_trips_company_id_agencies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_trips" ADD CONSTRAINT "corporate_trips_cost_centre_id_corporate_cost_centres_id_fk" FOREIGN KEY ("cost_centre_id") REFERENCES "public"."corporate_cost_centres"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_trips" ADD CONSTRAINT "corporate_trips_policy_id_corporate_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."corporate_policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_trips" ADD CONSTRAINT "corporate_trips_booked_by_agency_users_id_fk" FOREIGN KEY ("booked_by") REFERENCES "public"."agency_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "corporate_cost_centres_code_uq" ON "corporate_cost_centres" USING btree ("company_id",upper("code"));--> statement-breakpoint
CREATE UNIQUE INDEX "corporate_departments_name_uq" ON "corporate_departments" USING btree ("company_id",lower("name"));--> statement-breakpoint
CREATE INDEX "corporate_employees_company_idx" ON "corporate_employees" USING btree ("company_id","last_name");--> statement-breakpoint
CREATE UNIQUE INDEX "corporate_employees_code_uq" ON "corporate_employees" USING btree ("company_id","employee_code");--> statement-breakpoint
CREATE UNIQUE INDEX "corporate_invoices_period_uq" ON "corporate_invoices" USING btree ("company_id","period");--> statement-breakpoint
CREATE INDEX "corporate_policies_company_idx" ON "corporate_policies" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "corporate_trip_decisions_idx" ON "corporate_trip_decisions" USING btree ("booking_id","created_at");--> statement-breakpoint
CREATE INDEX "corporate_trips_company_idx" ON "corporate_trips" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "corporate_trips_status_idx" ON "corporate_trips" USING btree ("company_id","status");--> statement-breakpoint
ALTER TABLE "agencies" ADD CONSTRAINT "agencies_account_type_chk" CHECK ("agencies"."account_type" in ('AGENCY','CORPORATE'));