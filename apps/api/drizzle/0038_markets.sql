CREATE TABLE "markets" (
	"code" varchar(2) PRIMARY KEY NOT NULL,
	"name" varchar(80) NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"default_language" varchar(8) DEFAULT 'en' NOT NULL,
	"currencies" jsonb NOT NULL,
	"payment_methods" jsonb,
	"phone_code" varchar(6) NOT NULL,
	"phone_example" varchar(30) NOT NULL,
	"legal" jsonb NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "market" varchar(2) DEFAULT 'NP' NOT NULL;--> statement-breakpoint
ALTER TABLE "markets" ADD CONSTRAINT "markets_updated_by_staff_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "markets_one_default" ON "markets" USING btree ("is_default") WHERE "markets"."is_default";