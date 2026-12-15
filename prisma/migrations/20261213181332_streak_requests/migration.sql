-- CreateTable
CREATE TABLE "StreakRequest" (
    "id" UUID NOT NULL,
    "fromId" UUID NOT NULL,
    "toId" UUID NOT NULL,
    "deeds" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StreakRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StreakRequest_toId_idx" ON "StreakRequest"("toId");

-- CreateIndex
CREATE UNIQUE INDEX "StreakRequest_fromId_toId_key" ON "StreakRequest"("fromId", "toId");

-- AddForeignKey
ALTER TABLE "StreakRequest" ADD CONSTRAINT "StreakRequest_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StreakRequest" ADD CONSTRAINT "StreakRequest_toId_fkey" FOREIGN KEY ("toId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
