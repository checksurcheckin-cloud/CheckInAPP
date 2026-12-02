-- Clôture des périodes de paie par magasin (décision #45).

-- DropIndex
DROP INDEX "pay_periods_company_id_month_key";

-- DropIndex
DROP INDEX "payroll_exports_company_id_month_idx";

-- Une période existante valait pour toute l'entreprise : elle est recopiée
-- pour chacun de ses magasins (même statut, mêmes dates), puis retirée.
ALTER TABLE "pay_periods" ADD COLUMN "site_id" TEXT;

INSERT INTO "pay_periods" ("id", "company_id", "site_id", "month", "status", "closed_by", "closed_at", "reopened_by", "reopened_at", "reopen_reason", "updated_at")
SELECT gen_random_uuid()::text, p."company_id", s."id", p."month", p."status", p."closed_by", p."closed_at", p."reopened_by", p."reopened_at", p."reopen_reason", p."updated_at"
FROM "pay_periods" p
JOIN "sites" s ON s."company_id" = p."company_id"
WHERE p."site_id" IS NULL;

DELETE FROM "pay_periods" WHERE "site_id" IS NULL;

ALTER TABLE "pay_periods" ALTER COLUMN "site_id" SET NOT NULL;

-- Les exports déjà générés restent ceux de toute l'entreprise (site_id null).
ALTER TABLE "payroll_exports" ADD COLUMN "site_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "pay_periods_company_id_site_id_month_key" ON "pay_periods"("company_id", "site_id", "month");

-- CreateIndex
CREATE INDEX "payroll_exports_company_id_site_id_month_idx" ON "payroll_exports"("company_id", "site_id", "month");

-- AddForeignKey
ALTER TABLE "pay_periods" ADD CONSTRAINT "pay_periods_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_exports" ADD CONSTRAINT "payroll_exports_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE SET NULL ON UPDATE CASCADE;
