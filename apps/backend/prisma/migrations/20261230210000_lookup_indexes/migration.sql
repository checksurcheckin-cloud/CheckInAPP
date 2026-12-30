-- CreateIndex
CREATE INDEX "sites_company_id_idx" ON "sites"("company_id");

-- CreateIndex
CREATE INDEX "users_company_id_idx" ON "users"("company_id");

-- CreateIndex
CREATE INDEX "site_devices_site_id_idx" ON "site_devices"("site_id");

-- CreateIndex
CREATE INDEX "time_entries_user_id_timestamp_idx" ON "time_entries"("user_id", "timestamp");

-- CreateIndex
CREATE INDEX "time_entries_site_id_timestamp_idx" ON "time_entries"("site_id", "timestamp");

-- CreateIndex
CREATE INDEX "shifts_site_id_starts_at_idx" ON "shifts"("site_id", "starts_at");

-- CreateIndex
CREATE INDEX "shift_assignments_shift_id_idx" ON "shift_assignments"("shift_id");

-- CreateIndex
CREATE INDEX "shift_assignments_user_id_idx" ON "shift_assignments"("user_id");

-- CreateIndex
CREATE INDEX "shift_offers_shift_assignment_id_idx" ON "shift_offers"("shift_assignment_id");

-- CreateIndex
CREATE INDEX "availabilities_user_id_idx" ON "availabilities"("user_id");

