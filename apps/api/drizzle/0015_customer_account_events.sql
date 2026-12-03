CREATE TABLE "customer_account_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"action" varchar(12) NOT NULL,
	"reason" text NOT NULL,
	"staff_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_account_events_action_chk" CHECK ("customer_account_events"."action" in ('DEACTIVATE','REACTIVATE'))
);
--> statement-breakpoint
ALTER TABLE "customer_account_events" ADD CONSTRAINT "customer_account_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_account_events" ADD CONSTRAINT "customer_account_events_staff_id_staff_users_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_account_events_user_idx" ON "customer_account_events" USING btree ("user_id","created_at");