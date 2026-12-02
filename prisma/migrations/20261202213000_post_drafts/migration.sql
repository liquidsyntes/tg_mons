-- CreateTable
CREATE TABLE "post_drafts" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "target_channel_id" INTEGER,
    "title" TEXT,
    "draft_text" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'idea',
    "planned_for" TIMESTAMP(3),
    "note" TEXT,
    "target_format" TEXT NOT NULL DEFAULT 'text',
    "variants_json" TEXT,
    "source_analysis_id" INTEGER,
    "published_post_id" INTEGER,
    "publication_linked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "post_draft_references" (
    "id" SERIAL NOT NULL,
    "draft_id" INTEGER NOT NULL,
    "post_id" INTEGER NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_draft_references_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "post_drafts_user_id_status_idx" ON "post_drafts"("user_id", "status");

-- CreateIndex
CREATE INDEX "post_drafts_user_id_updated_at_idx" ON "post_drafts"("user_id", "updated_at");

-- CreateIndex
CREATE INDEX "post_drafts_published_post_id_idx" ON "post_drafts"("published_post_id");

-- CreateIndex
CREATE UNIQUE INDEX "post_draft_references_draft_id_post_id_key" ON "post_draft_references"("draft_id", "post_id");

-- CreateIndex
CREATE INDEX "post_draft_references_post_id_idx" ON "post_draft_references"("post_id");

-- AddForeignKey
ALTER TABLE "post_drafts" ADD CONSTRAINT "post_drafts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_drafts" ADD CONSTRAINT "post_drafts_target_channel_id_fkey" FOREIGN KEY ("target_channel_id") REFERENCES "channels"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_drafts" ADD CONSTRAINT "post_drafts_published_post_id_fkey" FOREIGN KEY ("published_post_id") REFERENCES "posts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_draft_references" ADD CONSTRAINT "post_draft_references_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "post_drafts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_draft_references" ADD CONSTRAINT "post_draft_references_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Migrate active content-plan rows from user_saved_posts into post_drafts + post_draft_references
DO $$
DECLARE
    rec RECORD;
    new_draft_id INTEGER;
    target_ch_id INTEGER;
BEGIN
    FOR rec IN
        SELECT
            usp."user_id",
            usp."post_id",
            usp."note",
            usp."status",
            usp."planned_for",
            usp."draft_text",
            usp."published_post_id",
            usp."publication_linked_at",
            usp."created_at",
            usp."updated_at",
            COALESCE(
                NULLIF(LEFT(TRIM(SPLIT_PART(COALESCE(p."text", ''), E'\n', 1)), 120), ''),
                'Черновик по посту #' || p."id"
            ) AS "computed_title"
        FROM "user_saved_posts" usp
        JOIN "posts" p ON p."id" = usp."post_id"
        WHERE usp."draft_text" IS NOT NULL
           OR usp."planned_for" IS NOT NULL
           OR usp."published_post_id" IS NOT NULL
           OR usp."status" <> 'idea'
    LOOP
        SELECT uc."channel_id"
        INTO target_ch_id
        FROM "user_channels" uc
        JOIN "channels" c ON c."id" = uc."channel_id"
        WHERE uc."user_id" = rec."user_id"
          AND uc."is_active" = true
          AND uc."is_mine" = true
          AND c."isActive" = true
        ORDER BY uc."id" ASC
        LIMIT 1;

        INSERT INTO "post_drafts" (
            "user_id",
            "target_channel_id",
            "title",
            "draft_text",
            "status",
            "planned_for",
            "note",
            "target_format",
            "published_post_id",
            "publication_linked_at",
            "created_at",
            "updated_at"
        ) VALUES (
            rec."user_id",
            target_ch_id,
            rec."computed_title",
            COALESCE(rec."draft_text", ''),
            rec."status",
            rec."planned_for",
            rec."note",
            'text',
            rec."published_post_id",
            rec."publication_linked_at",
            rec."created_at",
            rec."updated_at"
        )
        RETURNING "id" INTO new_draft_id;

        INSERT INTO "post_draft_references" ("draft_id", "post_id", "position")
        VALUES (new_draft_id, rec."post_id", 0)
        ON CONFLICT ("draft_id", "post_id") DO NOTHING;
    END LOOP;
END $$;
