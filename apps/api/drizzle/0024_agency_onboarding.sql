CREATE TABLE "agency_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agency_id" uuid NOT NULL,
	"kind" varchar(24) NOT NULL,
	"title" varchar(200) NOT NULL,
	"reference" varchar(80),
	"starts_on" date NOT NULL,
	"ends_on" date,
	"notes" text,
	"file_name" varchar(200),
	"content_type" varchar(60),
	"size" integer,
	"storage_key" varchar(200),
	"terminated_at" timestamp with time zone,
	"terminated_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agency_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agency_id" uuid NOT NULL,
	"kind" varchar(24) NOT NULL,
	"file_name" varchar(200) NOT NULL,
	"content_type" varchar(60) NOT NULL,
	"size" integer NOT NULL,
	"storage_key" varchar(200) NOT NULL,
	"status" varchar(10) DEFAULT 'PENDING' NOT NULL,
	"reason" text,
	"uploaded_by_user_id" uuid,
	"uploaded_by_staff_id" uuid,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "agency_password_resets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agency_user_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agencies" ADD COLUMN "city" varchar(80);--> statement-breakpoint
ALTER TABLE "agencies" ADD COLUMN "website" varchar(200);--> statement-breakpoint
ALTER TABLE "agencies" ADD COLUMN "licence_number" varchar(60);--> statement-breakpoint
ALTER TABLE "agencies" ADD COLUMN "contact_name" varchar(120);--> statement-breakpoint
ALTER TABLE "agencies" ADD COLUMN "contact_phone" varchar(20);--> statement-breakpoint
ALTER TABLE "agencies" ADD COLUMN "registered_via" varchar(8) DEFAULT 'OPS' NOT NULL;--> statement-breakpoint
ALTER TABLE "agencies" ADD COLUMN "submitted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agency_status_history" ADD COLUMN "agency_user_id" uuid;--> statement-breakpoint
ALTER TABLE "agency_contracts" ADD CONSTRAINT "agency_contracts_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_contracts" ADD CONSTRAINT "agency_contracts_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_documents" ADD CONSTRAINT "agency_documents_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_documents" ADD CONSTRAINT "agency_documents_uploaded_by_user_id_agency_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."agency_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_documents" ADD CONSTRAINT "agency_documents_uploaded_by_staff_id_staff_users_id_fk" FOREIGN KEY ("uploaded_by_staff_id") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_documents" ADD CONSTRAINT "agency_documents_reviewed_by_staff_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_password_resets" ADD CONSTRAINT "agency_password_resets_agency_user_id_agency_users_id_fk" FOREIGN KEY ("agency_user_id") REFERENCES "public"."agency_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agency_contracts_agency_idx" ON "agency_contracts" USING btree ("agency_id","starts_on");--> statement-breakpoint
CREATE INDEX "agency_documents_agency_idx" ON "agency_documents" USING btree ("agency_id","created_at");--> statement-breakpoint
CREATE INDEX "agency_password_resets_user_idx" ON "agency_password_resets" USING btree ("agency_user_id","created_at");--> statement-breakpoint
ALTER TABLE "agency_status_history" ADD CONSTRAINT "agency_status_history_agency_user_id_agency_users_id_fk" FOREIGN KEY ("agency_user_id") REFERENCES "public"."agency_users"("id") ON DELETE no action ON UPDATE no action;