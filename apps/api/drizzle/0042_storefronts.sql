CREATE TABLE "agency_storefronts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agency_id" uuid NOT NULL,
	"status" varchar(12) DEFAULT 'DRAFT' NOT NULL,
	"subdomain" varchar(40) NOT NULL,
	"custom_domain" varchar(253),
	"domain_token" varchar(40),
	"domain_verified_at" timestamp with time zone,
	"display_name" varchar(80) NOT NULL,
	"tagline" varchar(160),
	"primary_color" varchar(7) NOT NULL,
	"accent_color" varchar(7) NOT NULL,
	"contact_email" varchar(254) NOT NULL,
	"contact_phone" varchar(20) NOT NULL,
	"address" text,
	"products" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"submitted_at" timestamp with time zone,
	"submitted_by" uuid,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" uuid,
	"review_note" text,
	"version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agency_storefronts_agency_id_unique" UNIQUE("agency_id"),
	CONSTRAINT "agency_storefronts_status_chk" CHECK ("agency_storefronts"."status" in ('DRAFT','SUBMITTED','ACTIVE','REJECTED','SUSPENDED')),
	CONSTRAINT "agency_storefronts_colour_chk" CHECK ("agency_storefronts"."primary_color" ~ '^#[0-9a-fA-F]{6}$' and "agency_storefronts"."accent_color" ~ '^#[0-9a-fA-F]{6}$')
);
--> statement-breakpoint
CREATE TABLE "storefront_logos" (
	"storefront_id" uuid PRIMARY KEY NOT NULL,
	"content_type" varchar(20) NOT NULL,
	"data" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "storefront_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"storefront_id" uuid NOT NULL,
	"slug" varchar(20) NOT NULL,
	"title" varchar(120) NOT NULL,
	"body" text NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	"updated_by_agency_user" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "storefront_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"storefront_id" uuid NOT NULL,
	"from_status" varchar(12),
	"to_status" varchar(12) NOT NULL,
	"staff_id" uuid,
	"agency_user_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_email_unique";--> statement-breakpoint
ALTER TABLE "bookings" DROP CONSTRAINT "bookings_channel_chk";--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "storefront_id" uuid;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD COLUMN "storefront_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "storefront_id" uuid;--> statement-breakpoint
ALTER TABLE "agency_storefronts" ADD CONSTRAINT "agency_storefronts_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_storefronts" ADD CONSTRAINT "agency_storefronts_submitted_by_agency_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."agency_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_storefronts" ADD CONSTRAINT "agency_storefronts_reviewed_by_staff_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "storefront_logos" ADD CONSTRAINT "storefront_logos_storefront_id_agency_storefronts_id_fk" FOREIGN KEY ("storefront_id") REFERENCES "public"."agency_storefronts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "storefront_pages" ADD CONSTRAINT "storefront_pages_storefront_id_agency_storefronts_id_fk" FOREIGN KEY ("storefront_id") REFERENCES "public"."agency_storefronts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "storefront_pages" ADD CONSTRAINT "storefront_pages_updated_by_agency_user_agency_users_id_fk" FOREIGN KEY ("updated_by_agency_user") REFERENCES "public"."agency_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "storefront_status_history" ADD CONSTRAINT "storefront_status_history_storefront_id_agency_storefronts_id_fk" FOREIGN KEY ("storefront_id") REFERENCES "public"."agency_storefronts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "storefront_status_history" ADD CONSTRAINT "storefront_status_history_staff_id_staff_users_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "storefront_status_history" ADD CONSTRAINT "storefront_status_history_agency_user_id_agency_users_id_fk" FOREIGN KEY ("agency_user_id") REFERENCES "public"."agency_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agency_storefronts_subdomain_uq" ON "agency_storefronts" USING btree ("subdomain");--> statement-breakpoint
CREATE UNIQUE INDEX "agency_storefronts_domain_uq" ON "agency_storefronts" USING btree ("custom_domain");--> statement-breakpoint
CREATE INDEX "agency_storefronts_status_idx" ON "agency_storefronts" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "storefront_pages_uq" ON "storefront_pages" USING btree ("storefront_id","slug");--> statement-breakpoint
CREATE INDEX "storefront_status_history_idx" ON "storefront_status_history" USING btree ("storefront_id","created_at");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_storefront_id_agency_storefronts_id_fk" FOREIGN KEY ("storefront_id") REFERENCES "public"."agency_storefronts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_storefront_id_agency_storefronts_id_fk" FOREIGN KEY ("storefront_id") REFERENCES "public"."agency_storefronts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_storefront_id_agency_storefronts_id_fk" FOREIGN KEY ("storefront_id") REFERENCES "public"."agency_storefronts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bookings_storefront_idx" ON "bookings" USING btree ("storefront_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_storefront_uq" ON "users" USING btree (coalesce("storefront_id", '00000000-0000-0000-0000-000000000000'::uuid),"email");--> statement-breakpoint
CREATE INDEX "users_storefront_idx" ON "users" USING btree ("storefront_id");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_channel_chk" CHECK (("bookings"."channel" = 'B2C' and "bookings"."agency_id" is null and "bookings"."agency_user_id" is null and "bookings"."storefront_id" is null) or ("bookings"."channel" = 'B2B' and "bookings"."agency_id" is not null and "bookings"."storefront_id" is null) or ("bookings"."channel" = 'B2B2C' and "bookings"."agency_id" is null and "bookings"."agency_user_id" is null and "bookings"."storefront_id" is not null));