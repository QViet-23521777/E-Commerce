ALTER TABLE "roles" DROP CONSTRAINT "roles_name_valid";--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_name_valid" CHECK ("roles"."name" in ('user','seller','admin','superadmin','hub_staff','shipper'));--> statement-breakpoint
INSERT INTO "roles" ("name", "description") VALUES ('hub_staff', 'Nhân viên kho'), ('shipper', 'Nhân viên giao hàng') ON CONFLICT ("name") DO NOTHING;
