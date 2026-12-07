-- CreateEnum
CREATE TYPE "TimeEntryCorrectionKind" AS ENUM ('void', 'replace');

-- CreateTable
CREATE TABLE "time_entry_corrections" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "time_entry_id" TEXT NOT NULL,
    "kind" "TimeEntryCorrectionKind" NOT NULL,
    "replacement_entry_id" TEXT,
    "reason" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "time_entry_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "time_entry_corrections_time_entry_id_key" ON "time_entry_corrections"("time_entry_id");
CREATE UNIQUE INDEX "time_entry_corrections_replacement_entry_id_key" ON "time_entry_corrections"("replacement_entry_id");
CREATE INDEX "time_entry_corrections_company_id_idx" ON "time_entry_corrections"("company_id");

-- AddForeignKey
ALTER TABLE "time_entry_corrections" ADD CONSTRAINT "time_entry_corrections_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "time_entry_corrections" ADD CONSTRAINT "time_entry_corrections_time_entry_id_fkey" FOREIGN KEY ("time_entry_id") REFERENCES "time_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "time_entry_corrections" ADD CONSTRAINT "time_entry_corrections_replacement_entry_id_fkey" FOREIGN KEY ("replacement_entry_id") REFERENCES "time_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "time_entry_corrections" ADD CONSTRAINT "time_entry_corrections_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Pointage brut intouchable (exigence légale de fiabilité, décision #52) :
-- toute modification ou suppression d'une ligne de time_entries est refusée
-- par la base elle-même, quel que soit le code qui l'essaie. Les corrections
-- passent par time_entry_corrections. Seule exception : la purge explicite
-- d'un jeu de démo (seed), qui pose d'abord, dans la même transaction,
--   SET LOCAL checkin.allow_time_entry_purge = 'on';
CREATE OR REPLACE FUNCTION forbid_time_entry_changes() RETURNS trigger AS $$
BEGIN
  IF current_setting('checkin.allow_time_entry_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'time_entries is append-only: % refused (use time_entry_corrections)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER time_entries_append_only
  BEFORE UPDATE OR DELETE ON "time_entries"
  FOR EACH ROW EXECUTE FUNCTION forbid_time_entry_changes();
