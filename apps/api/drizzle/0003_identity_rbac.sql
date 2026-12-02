CREATE TABLE "agencies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(20) NOT NULL,
	"legal_name" varchar(200) NOT NULL,
	"trade_name" varchar(200),
	"pan_vat_number" varchar(20),
	"email" varchar(254) NOT NULL,
	"phone" varchar(20),
	"address" text,
	"status" varchar(16) NOT NULL,
	"parent_agency_id" uuid,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "agencies_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "agency_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agency_id" uuid NOT NULL,
	"from_status" varchar(16),
	"to_status" varchar(16) NOT NULL,
	"reason" text,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agency_user_roles" (
	"agency_user_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agency_user_roles_agency_user_id_role_id_pk" PRIMARY KEY("agency_user_id","role_id")
);
--> statement-breakpoint
CREATE TABLE "agency_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agency_id" uuid NOT NULL,
	"email" varchar(254) NOT NULL,
	"password_hash" text NOT NULL,
	"full_name" varchar(120) NOT NULL,
	"phone" varchar(20),
	"is_active" boolean DEFAULT true NOT NULL,
	"failed_logins" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"token_version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "agency_users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "approval_policies" (
	"action" varchar(60) PRIMARY KEY NOT NULL,
	"enabled" boolean NOT NULL,
	"min_amount" numeric(12, 2),
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approval_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"action" varchar(60) NOT NULL,
	"status" varchar(12) NOT NULL,
	"payload" jsonb NOT NULL,
	"amount" numeric(12, 2),
	"entity_type" varchar(40),
	"entity_id" varchar(60),
	"summary" varchar(300) NOT NULL,
	"requested_by" uuid NOT NULL,
	"request_note" text,
	"decided_by" uuid,
	"decision_note" text,
	"decided_at" timestamp with time zone,
	"result" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "permissions" (
	"code" varchar(60) PRIMARY KEY NOT NULL,
	"audience" varchar(10) NOT NULL,
	"group_name" varchar(40) NOT NULL,
	"label" varchar(200) NOT NULL,
	"sensitive" boolean DEFAULT false NOT NULL,
	"retired_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "role_permissions" (
	"role_id" uuid NOT NULL,
	"permission" varchar(60) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "role_permissions_role_id_permission_pk" PRIMARY KEY("role_id","permission")
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(40) NOT NULL,
	"name" varchar(80) NOT NULL,
	"description" text,
	"audience" varchar(10) NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"agency_id" uuid,
	"seeded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "staff_user_roles" (
	"staff_user_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"granted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_user_roles_staff_user_id_role_id_pk" PRIMARY KEY("staff_user_id","role_id")
);
--> statement-breakpoint
CREATE TABLE "staff_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(254) NOT NULL,
	"password_hash" text NOT NULL,
	"full_name" varchar(120) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"failed_logins" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"token_version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "staff_users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "token_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agencies" ADD CONSTRAINT "agencies_parent_agency_id_agencies_id_fk" FOREIGN KEY ("parent_agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agencies" ADD CONSTRAINT "agencies_approved_by_staff_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_status_history" ADD CONSTRAINT "agency_status_history_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_status_history" ADD CONSTRAINT "agency_status_history_actor_id_staff_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_user_roles" ADD CONSTRAINT "agency_user_roles_agency_user_id_agency_users_id_fk" FOREIGN KEY ("agency_user_id") REFERENCES "public"."agency_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_user_roles" ADD CONSTRAINT "agency_user_roles_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_users" ADD CONSTRAINT "agency_users_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_policies" ADD CONSTRAINT "approval_policies_updated_by_staff_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_requested_by_staff_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_decided_by_staff_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_permissions_code_fk" FOREIGN KEY ("permission") REFERENCES "public"."permissions"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_user_roles" ADD CONSTRAINT "staff_user_roles_staff_user_id_staff_users_id_fk" FOREIGN KEY ("staff_user_id") REFERENCES "public"."staff_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_user_roles" ADD CONSTRAINT "staff_user_roles_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agencies_status_idx" ON "agencies" USING btree ("status");--> statement-breakpoint
CREATE INDEX "agencies_parent_idx" ON "agencies" USING btree ("parent_agency_id");--> statement-breakpoint
CREATE INDEX "agency_status_history_agency_idx" ON "agency_status_history" USING btree ("agency_id","created_at");--> statement-breakpoint
CREATE INDEX "agency_users_agency_idx" ON "agency_users" USING btree ("agency_id");--> statement-breakpoint
CREATE INDEX "approval_requests_status_idx" ON "approval_requests" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "approval_requests_one_pending_uq" ON "approval_requests" USING btree ("action","entity_type","entity_id") WHERE status = 'PENDING';--> statement-breakpoint
CREATE UNIQUE INDEX "roles_code_uq" ON "roles" USING btree ("code") WHERE agency_id IS NULL;--> statement-breakpoint
CREATE INDEX "staff_user_roles_role_idx" ON "staff_user_roles" USING btree ("role_id");--> statement-breakpoint
-- ---------------------------------------------------------------- data migration (hand-written)
-- Roles referenced by existing accounts. Default grants are applied by the API at boot (seeded_at IS NULL).
INSERT INTO "roles" ("code", "name", "audience", "is_system") VALUES
  ('SUPER_ADMIN', 'Super Admin', 'STAFF', true),
  ('OPERATIONS_MANAGER', 'Operations Manager', 'STAFF', true),
  ('FINANCE_MANAGER', 'Finance Manager', 'STAFF', true),
  ('CUSTOMER_SUPPORT', 'Customer Support', 'STAFF', true),
  ('CMS_ADMIN', 'CMS Administrator', 'STAFF', true),
  ('CONTENT_MANAGER', 'Content Manager', 'STAFF', true),
  ('CONTENT_EDITOR', 'Content Editor', 'STAFF', true),
  ('MARKETING_MANAGER', 'Marketing Manager', 'STAFF', true);
--> statement-breakpoint
-- Operations admins keep their ids.
INSERT INTO "staff_users" ("id", "email", "password_hash", "full_name", "is_active", "failed_logins", "locked_until", "last_login_at", "created_at", "updated_at")
SELECT "id", "email", "password_hash", "full_name", "is_active", "failed_logins", "locked_until", "last_login_at", "created_at", "updated_at" FROM "admin_users";
--> statement-breakpoint
-- CMS users keep their ids too, unless the same email already has an operations account:
-- then the person becomes one staff account (operations password kept) holding both sets of roles.
CREATE TABLE "_cms_staff_map" ("cms_user_id" uuid PRIMARY KEY, "staff_user_id" uuid NOT NULL);
--> statement-breakpoint
INSERT INTO "_cms_staff_map" SELECT c."id", COALESCE(a."id", c."id") FROM "cms_users" c LEFT JOIN "admin_users" a ON a."email" = c."email";
--> statement-breakpoint
INSERT INTO "staff_users" ("id", "email", "password_hash", "full_name", "is_active", "failed_logins", "locked_until", "last_login_at", "created_at", "updated_at")
SELECT c."id", c."email", c."password_hash", c."full_name", c."is_active", c."failed_logins", c."locked_until", c."last_login_at", c."created_at", c."updated_at"
FROM "cms_users" c WHERE NOT EXISTS (SELECT 1 FROM "admin_users" a WHERE a."email" = c."email");
--> statement-breakpoint
INSERT INTO "staff_user_roles" ("staff_user_id", "role_id")
SELECT a."id", r."id" FROM "admin_users" a JOIN "roles" r ON r."code" = CASE a."role"
  WHEN 'SUPER_ADMIN' THEN 'SUPER_ADMIN' WHEN 'OPERATIONS' THEN 'OPERATIONS_MANAGER'
  WHEN 'FINANCE' THEN 'FINANCE_MANAGER' WHEN 'SUPPORT' THEN 'CUSTOMER_SUPPORT' END AND r."agency_id" IS NULL;
--> statement-breakpoint
INSERT INTO "staff_user_roles" ("staff_user_id", "role_id")
SELECT m."staff_user_id", r."id" FROM "cms_users" c JOIN "_cms_staff_map" m ON m."cms_user_id" = c."id"
JOIN "roles" r ON r."code" = CASE c."role" WHEN 'SUPER_ADMIN' THEN 'CMS_ADMIN' ELSE c."role" END AND r."agency_id" IS NULL
ON CONFLICT DO NOTHING;
