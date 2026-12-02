-- CreateEnum
CREATE TYPE "PayrollStatus" AS ENUM ('blue_collar', 'white_collar');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "external_payroll_id" TEXT,
ADD COLUMN     "payroll_status" "PayrollStatus";

-- CreateTable
CREATE TABLE "pay_code_mappings" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'all',
    "external_code" TEXT NOT NULL,
    "external_label" TEXT,
    "export_unit" TEXT NOT NULL,
    "updated_by" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pay_code_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pay_code_mappings_company_id_code_status_key" ON "pay_code_mappings"("company_id", "code", "status");

-- AddForeignKey
ALTER TABLE "pay_code_mappings" ADD CONSTRAINT "pay_code_mappings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

