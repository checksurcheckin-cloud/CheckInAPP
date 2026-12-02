-- AlterTable
ALTER TABLE "shift_assignments" ADD COLUMN     "from_market" BOOLEAN NOT NULL DEFAULT false;

-- Échanges déjà validés : l'assignation a été obtenue sur le marché.
UPDATE "shift_assignments" SET "from_market" = true
WHERE "id" IN (SELECT "shift_assignment_id" FROM "shift_offers" WHERE "status" = 'approved');
