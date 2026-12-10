-- CreateIndex
CREATE INDEX "mentions_source_post_id_idx" ON "mentions"("source_post_id");

-- CreateIndex
CREATE INDEX "mentions_target_tg_id_created_at_idx" ON "mentions"("target_tg_id", "created_at");
