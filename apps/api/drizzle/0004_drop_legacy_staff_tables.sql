-- Hand-ordered: release old FKs, remap merged CMS accounts, point FKs at staff_users, then drop legacy tables.
ALTER TABLE "cancellations" DROP CONSTRAINT "cancellations_resolved_by_admin_users_id_fk";
--> statement-breakpoint
ALTER TABLE "cms_entries" DROP CONSTRAINT "cms_entries_published_by_cms_users_id_fk";
--> statement-breakpoint
ALTER TABLE "cms_entries" DROP CONSTRAINT "cms_entries_assigned_to_cms_users_id_fk";
--> statement-breakpoint
ALTER TABLE "cms_entries" DROP CONSTRAINT "cms_entries_created_by_cms_users_id_fk";
--> statement-breakpoint
ALTER TABLE "cms_entries" DROP CONSTRAINT "cms_entries_updated_by_cms_users_id_fk";
--> statement-breakpoint
ALTER TABLE "cms_entry_versions" DROP CONSTRAINT "cms_entry_versions_actor_id_cms_users_id_fk";
--> statement-breakpoint
ALTER TABLE "cms_media" DROP CONSTRAINT "cms_media_uploaded_by_cms_users_id_fk";
--> statement-breakpoint
ALTER TABLE "cms_settings" DROP CONSTRAINT "cms_settings_updated_by_cms_users_id_fk";
--> statement-breakpoint
ALTER TABLE "refunds" DROP CONSTRAINT "refunds_processed_by_admin_users_id_fk";
--> statement-breakpoint
UPDATE "cms_entries" e SET "published_by" = m."staff_user_id" FROM "_cms_staff_map" m WHERE e."published_by" = m."cms_user_id" AND m."cms_user_id" <> m."staff_user_id";
--> statement-breakpoint
UPDATE "cms_entries" e SET "assigned_to" = m."staff_user_id" FROM "_cms_staff_map" m WHERE e."assigned_to" = m."cms_user_id" AND m."cms_user_id" <> m."staff_user_id";
--> statement-breakpoint
UPDATE "cms_entries" e SET "created_by" = m."staff_user_id" FROM "_cms_staff_map" m WHERE e."created_by" = m."cms_user_id" AND m."cms_user_id" <> m."staff_user_id";
--> statement-breakpoint
UPDATE "cms_entries" e SET "updated_by" = m."staff_user_id" FROM "_cms_staff_map" m WHERE e."updated_by" = m."cms_user_id" AND m."cms_user_id" <> m."staff_user_id";
--> statement-breakpoint
UPDATE "cms_entry_versions" v SET "actor_id" = m."staff_user_id" FROM "_cms_staff_map" m WHERE v."actor_id" = m."cms_user_id" AND m."cms_user_id" <> m."staff_user_id";
--> statement-breakpoint
UPDATE "cms_media" x SET "uploaded_by" = m."staff_user_id" FROM "_cms_staff_map" m WHERE x."uploaded_by" = m."cms_user_id" AND m."cms_user_id" <> m."staff_user_id";
--> statement-breakpoint
UPDATE "cms_settings" x SET "updated_by" = m."staff_user_id" FROM "_cms_staff_map" m WHERE x."updated_by" = m."cms_user_id" AND m."cms_user_id" <> m."staff_user_id";
--> statement-breakpoint
ALTER TABLE "cancellations" ADD CONSTRAINT "cancellations_resolved_by_staff_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "cms_entries" ADD CONSTRAINT "cms_entries_published_by_staff_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "cms_entries" ADD CONSTRAINT "cms_entries_assigned_to_staff_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "cms_entries" ADD CONSTRAINT "cms_entries_created_by_staff_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "cms_entries" ADD CONSTRAINT "cms_entries_updated_by_staff_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "cms_entry_versions" ADD CONSTRAINT "cms_entry_versions_actor_id_staff_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "cms_media" ADD CONSTRAINT "cms_media_uploaded_by_staff_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "cms_settings" ADD CONSTRAINT "cms_settings_updated_by_staff_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_processed_by_staff_users_id_fk" FOREIGN KEY ("processed_by") REFERENCES "public"."staff_users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
DROP TABLE "admin_users";
--> statement-breakpoint
DROP TABLE "cms_users";
--> statement-breakpoint
DROP TABLE "_cms_staff_map";
