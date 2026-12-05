CREATE TABLE "agency_customer_travellers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"agency_id" uuid NOT NULL,
	"title" varchar(8) NOT NULL,
	"first_name" varchar(40) NOT NULL,
	"last_name" varchar(40) NOT NULL,
	"gender" varchar(6) NOT NULL,
	"date_of_birth" date,
	"nationality" varchar(2) NOT NULL,
	"document_type" varchar(12),
	"document_number_encrypted" text,
	"document_number_last4" varchar(4),
	"document_country" varchar(2),
	"document_expiry" date,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agency_customer_travellers_gender_chk" CHECK ("agency_customer_travellers"."gender" in ('MALE','FEMALE'))
);
--> statement-breakpoint
CREATE TABLE "agency_customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agency_id" uuid NOT NULL,
	"full_name" varchar(120) NOT NULL,
	"email" varchar(254),
	"phone" varchar(20),
	"address" text,
	"notes" text,
	"created_by" uuid,
	"last_booked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "agency_customer_id" uuid;--> statement-breakpoint
ALTER TABLE "agency_customer_travellers" ADD CONSTRAINT "agency_customer_travellers_customer_id_agency_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."agency_customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_customer_travellers" ADD CONSTRAINT "agency_customer_travellers_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_customers" ADD CONSTRAINT "agency_customers_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_customers" ADD CONSTRAINT "agency_customers_created_by_agency_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."agency_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agency_customer_travellers_customer_idx" ON "agency_customer_travellers" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "agency_customers_agency_idx" ON "agency_customers" USING btree ("agency_id","full_name");--> statement-breakpoint
CREATE INDEX "agency_customers_agency_email_idx" ON "agency_customers" USING btree ("agency_id","email");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_agency_customer_id_agency_customers_id_fk" FOREIGN KEY ("agency_customer_id") REFERENCES "public"."agency_customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bookings_agency_customer_idx" ON "bookings" USING btree ("agency_customer_id","created_at");