-- DropForeignKey
ALTER TABLE "ai_reports" DROP CONSTRAINT "ai_reports_channel_id_fkey";

-- AddForeignKey
ALTER TABLE "ai_reports" ADD CONSTRAINT "ai_reports_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE SET NULL ON UPDATE CASCADE;
