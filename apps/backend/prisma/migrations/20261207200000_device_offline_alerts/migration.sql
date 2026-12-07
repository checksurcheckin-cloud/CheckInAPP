-- Alerte aux managers quand une tablette ne répond plus (décision #54).
ALTER TYPE "NotificationType" ADD VALUE 'device_offline';
ALTER TYPE "NotificationType" ADD VALUE 'device_online';

ALTER TABLE "site_devices" ADD COLUMN "offline_alerted_at" TIMESTAMP(3);
ALTER TABLE "site_devices" ADD COLUMN "offline_alerted_user_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];
