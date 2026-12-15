-- CreateTable
CREATE TABLE "QuranWord" (
    "id" INTEGER NOT NULL,
    "chapter" INTEGER NOT NULL,
    "verse" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "textUthmani" TEXT NOT NULL,

    CONSTRAINT "QuranWord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuranWordMeaning" (
    "id" INTEGER NOT NULL,
    "resourceId" INTEGER NOT NULL,
    "wordId" INTEGER NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "QuranWordMeaning_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuranResource" (
    "group" TEXT NOT NULL,
    "resourceId" INTEGER NOT NULL,
    "language" TEXT,
    "rows" INTEGER NOT NULL DEFAULT 0,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuranResource_pkey" PRIMARY KEY ("group","resourceId")
);

-- CreateTable
CREATE TABLE "QuranTranslation" (
    "key" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "lastUpdate" INTEGER NOT NULL,
    "title" TEXT,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuranTranslation_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "QuranTranslationAyah" (
    "key" TEXT NOT NULL,
    "surah" INTEGER NOT NULL,
    "ayah" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "footnotes" TEXT,

    CONSTRAINT "QuranTranslationAyah_pkey" PRIMARY KEY ("key","surah","ayah")
);

-- CreateTable
CREATE TABLE "ContentSyncState" (
    "name" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContentSyncState_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE INDEX "QuranWord_chapter_verse_position_idx" ON "QuranWord"("chapter", "verse", "position");

-- CreateIndex
CREATE INDEX "QuranWordMeaning_resourceId_wordId_idx" ON "QuranWordMeaning"("resourceId", "wordId");
