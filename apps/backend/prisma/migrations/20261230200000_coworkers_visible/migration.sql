-- Collègues de shift affichés dans l'app mobile (réglage de l'entreprise).
ALTER TABLE "companies" ADD COLUMN "coworkers_visible" BOOLEAN NOT NULL DEFAULT true;
