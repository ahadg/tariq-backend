-- AlterTable
ALTER TABLE "User" ADD COLUMN     "displayName" TEXT,
ADD COLUMN     "timezone" TEXT NOT NULL DEFAULT 'UTC';

-- CreateTable
CREATE TABLE "Device" (
    "token" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "platform" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Device_pkey" PRIMARY KEY ("token")
);

-- CreateTable
CREATE TABLE "NotificationSettings" (
    "userId" UUID NOT NULL,
    "friendDone" BOOLEAN NOT NULL DEFAULT true,
    "atRisk" BOOLEAN NOT NULL DEFAULT true,
    "atRiskTime" TEXT NOT NULL DEFAULT '21:30',
    "morning" BOOLEAN NOT NULL DEFAULT true,
    "morningTime" TEXT NOT NULL DEFAULT '08:00',
    "sound" BOOLEAN NOT NULL DEFAULT true,
    "shareMode" TEXT NOT NULL DEFAULT 'ask',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationSettings_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "DeedDay" (
    "userId" UUID NOT NULL,
    "deed" TEXT NOT NULL,
    "day" TEXT NOT NULL,

    CONSTRAINT "DeedDay_pkey" PRIMARY KEY ("userId","deed","day")
);

-- CreateTable
CREATE TABLE "BuddyInvite" (
    "code" TEXT NOT NULL,
    "fromId" UUID NOT NULL,
    "deeds" TEXT[],
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BuddyInvite_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "BuddyPair" (
    "id" UUID NOT NULL,
    "userAId" UUID NOT NULL,
    "userBId" UUID NOT NULL,
    "deeds" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BuddyPair_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Device_userId_idx" ON "Device"("userId");

-- CreateIndex
CREATE INDEX "BuddyInvite_fromId_idx" ON "BuddyInvite"("fromId");

-- CreateIndex
CREATE INDEX "BuddyPair_userBId_idx" ON "BuddyPair"("userBId");

-- CreateIndex
CREATE UNIQUE INDEX "BuddyPair_userAId_userBId_key" ON "BuddyPair"("userAId", "userBId");

-- AddForeignKey
ALTER TABLE "Device" ADD CONSTRAINT "Device_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationSettings" ADD CONSTRAINT "NotificationSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeedDay" ADD CONSTRAINT "DeedDay_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuddyInvite" ADD CONSTRAINT "BuddyInvite_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuddyPair" ADD CONSTRAINT "BuddyPair_userAId_fkey" FOREIGN KEY ("userAId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuddyPair" ADD CONSTRAINT "BuddyPair_userBId_fkey" FOREIGN KEY ("userBId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
