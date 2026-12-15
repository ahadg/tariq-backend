-- CreateTable
CREATE TABLE "TahajjudStatus" (
    "userId" UUID NOT NULL,
    "alarmTime" TEXT,
    "reportedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "prayedAt" TIMESTAMP(3),
    "city" TEXT,
    "country" TEXT,

    CONSTRAINT "TahajjudStatus_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE INDEX "TahajjudStatus_reportedAt_idx" ON "TahajjudStatus"("reportedAt");

-- CreateIndex
CREATE INDEX "TahajjudStatus_prayedAt_idx" ON "TahajjudStatus"("prayedAt");

-- AddForeignKey
ALTER TABLE "TahajjudStatus" ADD CONSTRAINT "TahajjudStatus_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
