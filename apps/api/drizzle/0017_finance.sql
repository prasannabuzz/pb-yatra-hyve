CREATE TABLE "gateway_settlement_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"settlement_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"merchant_reference" varchar(100),
	"gateway_reference" varchar(100),
	"amount" numeric(12, 2) NOT NULL,
	"fee" numeric(12, 2) DEFAULT 0 NOT NULL,
	"match" varchar(16) NOT NULL,
	"payment_id" uuid,
	"refund_id" uuid,
	"expected_amount" numeric(12, 2),
	CONSTRAINT "gateway_settlement_lines_match_chk" CHECK ("gateway_settlement_lines"."match" in ('MATCHED','AMOUNT_MISMATCH','NOT_FOUND','ALREADY_SETTLED','DUPLICATE'))
);
--> statement-breakpoint
CREATE TABLE "gateway_settlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" varchar(16) NOT NULL,
	"gateway" varchar(20) NOT NULL,
	"settlement_date" date NOT NULL,
	"bank_reference" varchar(100) NOT NULL,
	"status" varchar(10) DEFAULT 'DRAFT' NOT NULL,
	"gross" numeric(12, 2) NOT NULL,
	"fees" numeric(12, 2) NOT NULL,
	"net" numeric(12, 2) NOT NULL,
	"note" text,
	"uploaded_by" uuid NOT NULL,
	"posted_by" uuid,
	"posted_at" timestamp with time zone,
	"journal_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gateway_settlements_reference_unique" UNIQUE("reference"),
	CONSTRAINT "gateway_settlements_status_chk" CHECK ("gateway_settlements"."status" in ('DRAFT','POSTED','DISCARDED')),
	CONSTRAINT "gateway_settlements_net_chk" CHECK ("gateway_settlements"."net" = "gateway_settlements"."gross" - "gateway_settlements"."fees")
);
--> statement-breakpoint
CREATE TABLE "invoice_sequences" (
	"series" varchar(24) PRIMARY KEY NOT NULL,
	"last_number" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" varchar(30) NOT NULL,
	"kind" varchar(12) NOT NULL,
	"fiscal_year" varchar(7) NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"booking_id" uuid NOT NULL,
	"refund_id" uuid,
	"original_invoice_id" uuid,
	"seller_name" varchar(200) NOT NULL,
	"seller_pan" varchar(20),
	"seller_address" varchar(300),
	"buyer_name" varchar(200) NOT NULL,
	"buyer_pan" varchar(20),
	"buyer_email" varchar(254),
	"supplier_amount" numeric(12, 2) NOT NULL,
	"service_amount" numeric(12, 2) NOT NULL,
	"taxable_amount" numeric(12, 2) NOT NULL,
	"vat_amount" numeric(12, 2) NOT NULL,
	"vat_rate" numeric(5, 2) NOT NULL,
	"total" numeric(12, 2) NOT NULL,
	"lines" jsonb NOT NULL,
	CONSTRAINT "invoices_number_unique" UNIQUE("number"),
	CONSTRAINT "invoices_kind_chk" CHECK ("invoices"."kind" in ('INVOICE','CREDIT_NOTE')),
	CONSTRAINT "invoices_totals_chk" CHECK ("invoices"."total" = "invoices"."supplier_amount" + "invoices"."service_amount" and "invoices"."service_amount" = "invoices"."taxable_amount" + "invoices"."vat_amount"),
	CONSTRAINT "invoices_credit_note_chk" CHECK ("invoices"."kind" = 'INVOICE' or ("invoices"."refund_id" is not null and "invoices"."original_invoice_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "refund_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"refund_id" uuid NOT NULL,
	"action" varchar(12) NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"note" text,
	"actor_type" varchar(12) NOT NULL,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refund_events_action_chk" CHECK ("refund_events"."action" in ('REQUESTED','APPROVED','REJECTED','PAID'))
);
--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "requested_by_type" varchar(12) DEFAULT 'system' NOT NULL;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "requested_by" uuid;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "requested_amount" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "approved_by" uuid;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "decision_note" text;--> statement-breakpoint
ALTER TABLE "gateway_settlement_lines" ADD CONSTRAINT "gateway_settlement_lines_settlement_id_gateway_settlements_id_fk" FOREIGN KEY ("settlement_id") REFERENCES "public"."gateway_settlements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_settlement_lines" ADD CONSTRAINT "gateway_settlement_lines_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_settlement_lines" ADD CONSTRAINT "gateway_settlement_lines_refund_id_refunds_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."refunds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_settlements" ADD CONSTRAINT "gateway_settlements_uploaded_by_staff_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_settlements" ADD CONSTRAINT "gateway_settlements_posted_by_staff_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_settlements" ADD CONSTRAINT "gateway_settlements_journal_id_ledger_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."ledger_journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_refund_id_refunds_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."refunds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_events" ADD CONSTRAINT "refund_events_refund_id_refunds_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."refunds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gateway_settlement_lines_settlement_idx" ON "gateway_settlement_lines" USING btree ("settlement_id");--> statement-breakpoint
CREATE INDEX "gateway_settlement_lines_payment_idx" ON "gateway_settlement_lines" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "gateway_settlement_lines_refund_idx" ON "gateway_settlement_lines" USING btree ("refund_id");--> statement-breakpoint
CREATE INDEX "gateway_settlements_gateway_idx" ON "gateway_settlements" USING btree ("gateway","settlement_date");--> statement-breakpoint
CREATE UNIQUE INDEX "gateway_settlements_bank_ref_uq" ON "gateway_settlements" USING btree ("gateway","bank_reference") WHERE status <> 'DISCARDED';--> statement-breakpoint
CREATE INDEX "invoices_issued_idx" ON "invoices" USING btree ("issued_at");--> statement-breakpoint
CREATE INDEX "invoices_booking_idx" ON "invoices" USING btree ("booking_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_booking_invoice_uq" ON "invoices" USING btree ("booking_id") WHERE kind = 'INVOICE';--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_refund_uq" ON "invoices" USING btree ("refund_id") WHERE kind = 'CREDIT_NOTE';--> statement-breakpoint
CREATE INDEX "refund_events_refund_idx" ON "refund_events" USING btree ("refund_id","created_at");--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_requested_by_staff_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_approved_by_staff_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "refunds_status_idx" ON "refunds" USING btree ("status","created_at");--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_status_chk" CHECK ("refunds"."status" in ('REQUESTED','PENDING','PROCESSED','REJECTED'));--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_amount_chk" CHECK ("refunds"."amount" > 0);--> statement-breakpoint
CREATE TRIGGER refund_events_immutable BEFORE UPDATE OR DELETE ON "refund_events" FOR EACH ROW EXECUTE FUNCTION yh_forbid_change();--> statement-breakpoint
CREATE TRIGGER gateway_settlement_lines_immutable BEFORE UPDATE OR DELETE ON "gateway_settlement_lines" FOR EACH ROW EXECUTE FUNCTION yh_forbid_change();--> statement-breakpoint
CREATE TRIGGER invoices_immutable BEFORE UPDATE OR DELETE ON "invoices" FOR EACH ROW EXECUTE FUNCTION yh_forbid_change();--> statement-breakpoint
CREATE OR REPLACE FUNCTION yh_settlement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'gateway settlements cannot be deleted' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'a % settlement cannot change', lower(OLD.status) USING ERRCODE = 'P0001';
  END IF;
  IF NEW.gateway <> OLD.gateway OR NEW.gross <> OLD.gross OR NEW.fees <> OLD.fees OR NEW.reference <> OLD.reference THEN
    RAISE EXCEPTION 'settlement totals cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER gateway_settlements_guard BEFORE UPDATE OR DELETE ON "gateway_settlements" FOR EACH ROW EXECUTE FUNCTION yh_settlement_guard();--> statement-breakpoint
-- History for refunds made before 3.5: they were approved when created.
INSERT INTO "refund_events" ("refund_id", "action", "amount", "note", "actor_type", "created_at")
  SELECT "id", 'REQUESTED', "amount", "reason", 'system', "created_at" FROM "refunds";--> statement-breakpoint
INSERT INTO "refund_events" ("refund_id", "action", "amount", "note", "actor_type", "created_at")
  SELECT "id", 'APPROVED', "amount", 'Approved when requested (before 3.5)', 'system', "created_at" FROM "refunds" WHERE "status" IN ('PENDING','PROCESSED');--> statement-breakpoint
INSERT INTO "refund_events" ("refund_id", "action", "amount", "note", "actor_type", "actor_id", "created_at")
  SELECT "id", 'PAID', "amount", "gateway_reference", CASE WHEN "processed_by" IS NULL THEN 'system' ELSE 'staff' END, "processed_by", coalesce("processed_at", "created_at") FROM "refunds" WHERE "status" = 'PROCESSED';--> statement-breakpoint
INSERT INTO "refund_events" ("refund_id", "action", "amount", "note", "actor_type", "created_at")
  SELECT "id", 'REJECTED', "amount", null, 'system', "created_at" FROM "refunds" WHERE "status" = 'REJECTED';
--> statement-breakpoint
INSERT INTO "invoice_sequences" ("series", "last_number") VALUES ('START', 0);
