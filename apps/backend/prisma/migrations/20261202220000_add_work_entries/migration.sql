-- CreateTable
CREATE TABLE "work_entries" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "site_id" TEXT,
    "date" TIMESTAMP(3) NOT NULL,
    "code" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,
    "unit" TEXT NOT NULL,
    "reason" TEXT,
    "origin" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "source_key" TEXT,
    "meta" JSONB,
    "validated_by" TEXT,
    "validated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_entry_audits" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "work_entry_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "by" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "comment" TEXT,

    CONSTRAINT "work_entry_audits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "work_entries_company_id_date_idx" ON "work_entries"("company_id", "date");

-- CreateIndex
CREATE INDEX "work_entries_user_id_date_idx" ON "work_entries"("user_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "work_entries_company_id_source_key_key" ON "work_entries"("company_id", "source_key");

-- CreateIndex
CREATE INDEX "work_entry_audits_work_entry_id_idx" ON "work_entry_audits"("work_entry_id");

-- AddForeignKey
ALTER TABLE "work_entries" ADD CONSTRAINT "work_entries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_entries" ADD CONSTRAINT "work_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

