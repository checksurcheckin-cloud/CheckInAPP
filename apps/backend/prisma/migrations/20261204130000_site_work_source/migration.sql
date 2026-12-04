-- Source du calcul des prestations par magasin (décision #47).

-- CreateEnum
CREATE TYPE "WorkSource" AS ENUM ('clock', 'schedule');

-- AlterTable
ALTER TABLE "sites" ADD COLUMN "work_source" "WorkSource" NOT NULL DEFAULT 'clock';
