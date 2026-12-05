CREATE TABLE "agency_wallet_alerts" (
	"agency_id" uuid PRIMARY KEY NOT NULL,
	"low_balance_below" numeric(12, 2),
	"credit_use_percent" integer,
	"low_balance_armed" boolean DEFAULT true NOT NULL,
	"credit_use_armed" boolean DEFAULT true NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agency_wallet_alerts_low_chk" CHECK ("agency_wallet_alerts"."low_balance_below" is null or "agency_wallet_alerts"."low_balance_below" >= 0),
	CONSTRAINT "agency_wallet_alerts_pct_chk" CHECK ("agency_wallet_alerts"."credit_use_percent" is null or "agency_wallet_alerts"."credit_use_percent" between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "topup_requests" DROP CONSTRAINT "topup_requests_status_chk";--> statement-breakpoint
ALTER TABLE "gateway_settlement_lines" ADD COLUMN "topup_id" uuid;--> statement-breakpoint
ALTER TABLE "topup_requests" ADD COLUMN "purpose" varchar(10) DEFAULT 'TOPUP' NOT NULL;--> statement-breakpoint
ALTER TABLE "topup_requests" ADD COLUMN "gateway" varchar(20);--> statement-breakpoint
ALTER TABLE "topup_requests" ADD COLUMN "merchant_reference" varchar(60);--> statement-breakpoint
ALTER TABLE "topup_requests" ADD COLUMN "gateway_reference" varchar(100);--> statement-breakpoint
ALTER TABLE "topup_requests" ADD COLUMN "verified_amount" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "topup_requests" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "topup_requests" ADD COLUMN "verification_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "topup_requests" ADD COLUMN "slip_storage_key" varchar(200);--> statement-breakpoint
ALTER TABLE "topup_requests" ADD COLUMN "slip_content_type" varchar(60);--> statement-breakpoint
ALTER TABLE "topup_requests" ADD COLUMN "slip_file_name" varchar(200);--> statement-breakpoint
ALTER TABLE "topup_requests" ADD COLUMN "slip_size" integer;--> statement-breakpoint
ALTER TABLE "agency_wallet_alerts" ADD CONSTRAINT "agency_wallet_alerts_agency_id_agencies_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_wallet_alerts" ADD CONSTRAINT "agency_wallet_alerts_updated_by_agency_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."agency_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_settlement_lines" ADD CONSTRAINT "gateway_settlement_lines_topup_id_topup_requests_id_fk" FOREIGN KEY ("topup_id") REFERENCES "public"."topup_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topup_requests" ADD CONSTRAINT "topup_requests_merchant_reference_unique" UNIQUE("merchant_reference");--> statement-breakpoint
ALTER TABLE "topup_requests" ADD CONSTRAINT "topup_requests_purpose_chk" CHECK ("topup_requests"."purpose" in ('TOPUP','REPAYMENT'));--> statement-breakpoint
ALTER TABLE "topup_requests" ADD CONSTRAINT "topup_requests_gateway_chk" CHECK (("topup_requests"."method" = 'GATEWAY') = ("topup_requests"."gateway" is not null and "topup_requests"."merchant_reference" is not null));--> statement-breakpoint
ALTER TABLE "topup_requests" ADD CONSTRAINT "topup_requests_status_chk" CHECK ("topup_requests"."status" in ('PENDING','APPROVED','REJECTED','CANCELLED','UNPAID','FAILED'));