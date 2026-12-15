-- Profile pictures: when one was uploaded (null = default avatar).
ALTER TABLE "User" ADD COLUMN "avatarAt" TIMESTAMP(3);
