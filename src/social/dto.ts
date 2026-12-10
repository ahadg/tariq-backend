import { Type } from 'class-transformer';
import { ArrayMaxSize, IsBoolean, IsIn, IsInt, IsISO8601, IsObject, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';

export const SHARE_KEYS = ['prayer', 'tahajjud', 'tasbih', 'quran', 'deeds'] as const;
type ShareKey = (typeof SHARE_KEYS)[number];

/** Which stat belongs to which share switch in the app. */
export const STAT_SHARE: Record<string, ShareKey> = {
  prayerStreak: 'prayer',
  tahajjudStreak: 'tahajjud',
  tasbihStreak: 'tasbih',
  tasbihTotal: 'tasbih',
  quranStreak: 'quran',
  quranJuz: 'quran',
  deedsThisWeek: 'deeds',
};

export class PublicProfileDto {
  @IsOptional() @IsString() @MaxLength(120) status?: string;
  @IsOptional() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(30, { each: true }) interests?: string[];
  /** e.g. { prayer: true, tahajjud: false, ... } */
  @IsOptional() @IsObject() shares?: Record<string, boolean>;
  /** e.g. { prayerStreak: 12, tasbihTotal: 4800, ... }. Only whole numbers; unshared ones are dropped. */
  @IsOptional() @IsObject() stats?: Record<string, number>;
}

export class ReportDto {
  @IsIn(['user', 'post', 'comment', 'message']) targetType: 'user' | 'post' | 'comment' | 'message';
  @IsString() @MaxLength(64) targetId: string;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class CreatePostDto {
  @IsIn(['reflection', 'dua', 'milestone']) kind: 'reflection' | 'dua' | 'milestone';
  @IsString() @MinLength(1) @MaxLength(1000) text: string;
  @IsOptional() @IsIn(['friends', 'ummah']) visibility?: 'friends' | 'ummah';
}

export class FeedQuery {
  @IsOptional() @IsIn(['friends', 'ummah']) scope?: 'friends' | 'ummah';
  @IsOptional() @IsISO8601() before?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) limit?: number;
}

export class ReactDto {
  @IsIn(['ameen', 'jazak', 'mashallah']) kind: 'ameen' | 'jazak' | 'mashallah';
}

export class CommentDto {
  @IsString() @MinLength(1) @MaxLength(500) text: string;
}

export class MessageDto {
  @IsString() @MinLength(1) @MaxLength(2000) text: string;
}

export class PageQuery {
  @IsOptional() @IsISO8601() before?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) limit?: number;
}

export class HeartbeatDto {
  @IsIn(['prayer', 'quran', 'tasbih', 'azkar', 'tahajjud']) activity: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
