-- Révocation des sessions : un jeton (accès ou rafraîchissement) émis avant
-- cette date est refusé. Posée quand le mot de passe change.
ALTER TABLE "users" ADD COLUMN "sessions_revoked_at" TIMESTAMP(3);
