-- AlterTable
ALTER TABLE "post_drafts" ADD COLUMN     "creation_key" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "post_drafts_user_id_niche_id_creation_key_key" ON "post_drafts"("user_id", "niche_id", "creation_key");

