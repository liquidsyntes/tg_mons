-- CreateTable
CREATE TABLE "user_niches" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "color" TEXT NOT NULL DEFAULT 'cyan',
    "default_cpm_category" TEXT NOT NULL DEFAULT 'general',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_niches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_niches_user_id_is_archived_sort_order_idx" ON "user_niches"("user_id", "is_archived", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "user_niches_user_id_lower_name_idx" ON "user_niches"("user_id", LOWER(BTRIM("name")));

-- AlterTable
ALTER TABLE "users" ADD COLUMN "active_niche_id" INTEGER;

-- AlterTable
ALTER TABLE "user_channels" ADD COLUMN "niche_id" INTEGER;

-- AlterTable
ALTER TABLE "user_saved_posts" ADD COLUMN "niche_id" INTEGER;

-- AlterTable
ALTER TABLE "post_drafts" ADD COLUMN "niche_id" INTEGER;

-- AlterTable
ALTER TABLE "ai_reports" ADD COLUMN "niche_id" INTEGER;

-- AlterTable
ALTER TABLE "alert_rules" ADD COLUMN "niche_id" INTEGER;

-- AlterTable
ALTER TABLE "ad_placements" ADD COLUMN "niche_id" INTEGER;

-- Backfill a default workspace ("Основная ниша") only for existing users who already own data
DO $$
DECLARE
    u RECORD;
    new_niche_id INTEGER;
    default_cpm TEXT;
    primary_mine_id INTEGER;
BEGIN
    FOR u IN
        SELECT usr."id"
        FROM "users" usr
        WHERE EXISTS (SELECT 1 FROM "user_channels" uc WHERE uc."user_id" = usr."id")
           OR EXISTS (SELECT 1 FROM "user_saved_posts" usp WHERE usp."user_id" = usr."id")
           OR EXISTS (SELECT 1 FROM "post_drafts" pd WHERE pd."user_id" = usr."id")
           OR EXISTS (SELECT 1 FROM "ai_reports" ar WHERE ar."user_id" = usr."id")
           OR EXISTS (SELECT 1 FROM "alert_rules" al WHERE al."user_id" = usr."id")
           OR EXISTS (SELECT 1 FROM "ad_placements" ap WHERE ap."user_id" = usr."id")
        ORDER BY usr."id" ASC
    LOOP
        SELECT NULLIF(BTRIM(uc."niche"), '')
        INTO default_cpm
        FROM "user_channels" uc
        WHERE uc."user_id" = u."id" AND uc."is_mine" = true
        ORDER BY uc."id" ASC
        LIMIT 1;

        IF default_cpm IS NULL THEN
            default_cpm := 'general';
        END IF;

        -- Ensure at most one is_mine row before adding partial unique index
        SELECT uc."id"
        INTO primary_mine_id
        FROM "user_channels" uc
        WHERE uc."user_id" = u."id" AND uc."is_mine" = true
        ORDER BY uc."id" ASC
        LIMIT 1;

        IF primary_mine_id IS NOT NULL THEN
            UPDATE "user_channels"
            SET "is_mine" = false
            WHERE "user_id" = u."id" AND "is_mine" = true AND "id" <> primary_mine_id;
        END IF;

        INSERT INTO "user_niches" ("user_id", "name", "default_cpm_category", "sort_order")
        VALUES (u."id", 'Основная ниша', default_cpm, 0)
        RETURNING "id" INTO new_niche_id;

        UPDATE "users"
        SET "active_niche_id" = new_niche_id
        WHERE "id" = u."id";

        UPDATE "user_channels"
        SET "niche_id" = new_niche_id
        WHERE "user_id" = u."id" AND "niche_id" IS NULL;

        UPDATE "user_saved_posts"
        SET "niche_id" = new_niche_id
        WHERE "user_id" = u."id" AND "niche_id" IS NULL;

        UPDATE "post_drafts"
        SET "niche_id" = new_niche_id
        WHERE "user_id" = u."id" AND "niche_id" IS NULL;

        UPDATE "ai_reports"
        SET "niche_id" = new_niche_id
        WHERE "user_id" = u."id" AND "niche_id" IS NULL;

        UPDATE "alert_rules"
        SET "niche_id" = new_niche_id
        WHERE "user_id" = u."id" AND "niche_id" IS NULL;

        UPDATE "ad_placements"
        SET "niche_id" = new_niche_id
        WHERE "user_id" = u."id" AND "niche_id" IS NULL;
    END LOOP;
END $$;

-- Enforce NOT NULL after backfill
ALTER TABLE "user_channels" ALTER COLUMN "niche_id" SET NOT NULL;
ALTER TABLE "user_saved_posts" ALTER COLUMN "niche_id" SET NOT NULL;
ALTER TABLE "post_drafts" ALTER COLUMN "niche_id" SET NOT NULL;

-- Drop old unique indexes
DROP INDEX "user_channels_user_id_channel_id_key";
DROP INDEX "user_saved_posts_user_id_post_id_key";

-- CreateIndex
CREATE UNIQUE INDEX "user_channels_niche_id_channel_id_key" ON "user_channels"("niche_id", "channel_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_channels_one_mine_per_niche_idx" ON "user_channels"("niche_id") WHERE "is_mine" = true;

-- CreateIndex
CREATE INDEX "user_channels_user_id_is_active_idx" ON "user_channels"("user_id", "is_active");

-- CreateIndex
CREATE INDEX "user_channels_niche_id_is_active_idx" ON "user_channels"("niche_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "user_saved_posts_niche_id_post_id_key" ON "user_saved_posts"("niche_id", "post_id");

-- CreateIndex
CREATE INDEX "user_saved_posts_niche_id_created_at_idx" ON "user_saved_posts"("niche_id", "created_at");

-- CreateIndex
CREATE INDEX "post_drafts_niche_id_status_idx" ON "post_drafts"("niche_id", "status");

-- CreateIndex
CREATE INDEX "post_drafts_niche_id_updated_at_idx" ON "post_drafts"("niche_id", "updated_at");

-- CreateIndex
CREATE INDEX "ai_reports_user_id_niche_id_created_at_idx" ON "ai_reports"("user_id", "niche_id", "created_at");

-- CreateIndex
CREATE INDEX "alert_rules_niche_id_idx" ON "alert_rules"("niche_id");

-- CreateIndex
CREATE INDEX "ad_placements_niche_id_idx" ON "ad_placements"("niche_id");

-- AddForeignKey
ALTER TABLE "user_niches" ADD CONSTRAINT "user_niches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_active_niche_id_fkey" FOREIGN KEY ("active_niche_id") REFERENCES "user_niches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_channels" ADD CONSTRAINT "user_channels_niche_id_fkey" FOREIGN KEY ("niche_id") REFERENCES "user_niches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_saved_posts" ADD CONSTRAINT "user_saved_posts_niche_id_fkey" FOREIGN KEY ("niche_id") REFERENCES "user_niches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_drafts" ADD CONSTRAINT "post_drafts_niche_id_fkey" FOREIGN KEY ("niche_id") REFERENCES "user_niches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_reports" ADD CONSTRAINT "ai_reports_niche_id_fkey" FOREIGN KEY ("niche_id") REFERENCES "user_niches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_rules" ADD CONSTRAINT "alert_rules_niche_id_fkey" FOREIGN KEY ("niche_id") REFERENCES "user_niches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_placements" ADD CONSTRAINT "ad_placements_niche_id_fkey" FOREIGN KEY ("niche_id") REFERENCES "user_niches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
