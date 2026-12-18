-- CreateEnum
CREATE TYPE "PostDraftVersionReason" AS ENUM ('initial', 'manual', 'checkpoint', 'ai_generation', 'ai_edit', 'before_restore', 'restore');

-- CreateTable
CREATE TABLE "post_draft_versions" (
    "id" SERIAL NOT NULL,
    "draft_id" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "reason" "PostDraftVersionReason" NOT NULL,
    "title" TEXT,
    "draft_text" TEXT NOT NULL,
    "brief" JSONB NOT NULL,
    "target_format" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_draft_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "post_draft_versions_draft_id_number_key" ON "post_draft_versions"("draft_id", "number");

-- AddForeignKey
ALTER TABLE "post_draft_versions" ADD CONSTRAINT "post_draft_versions_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "post_drafts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
