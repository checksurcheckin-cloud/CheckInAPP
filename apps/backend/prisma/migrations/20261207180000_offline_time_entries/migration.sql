-- File d'attente hors connexion de la tablette (décision #53).
ALTER TYPE "NotificationType" ADD VALUE 'offline_clock_rejected';

ALTER TABLE "time_entries" ADD COLUMN "client_entry_id" TEXT;
ALTER TABLE "time_entries" ADD COLUMN "captured_offline" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "time_entries_device_id_client_entry_id_key" ON "time_entries"("device_id", "client_entry_id");
