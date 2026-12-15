import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID, IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { DEEDS, type Deed } from './deeds';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Deeds to keep streaks on. Empty = just friends. */
export class DeedsDto {
  @IsArray() @ArrayMaxSize(5) @IsIn(DEEDS, { each: true }) deeds: Deed[];
}

export class StreakRequestDto {
  @IsUUID() friendId: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5) @IsIn(DEEDS, { each: true }) deeds: Deed[];
}

export class MarkDeedDto {
  @IsIn(DEEDS) deed: Deed;
  @IsBoolean() done: boolean;
  /** The phone's local date, "YYYY-MM-DD". Must be today or yesterday for the user. */
  @Matches(/^\d{4}-\d{2}-\d{2}$/) day: string;
}

export class ProfileDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(40) displayName?: string;
  @IsOptional() @IsString() @MaxLength(64) timezone?: string;
}

export class NotificationSettingsDto {
  @IsOptional() @IsBoolean() friendDone?: boolean;
  @IsOptional() @IsBoolean() atRisk?: boolean;
  @IsOptional() @Matches(HHMM) atRiskTime?: string;
  @IsOptional() @IsBoolean() morning?: boolean;
  @IsOptional() @Matches(HHMM) morningTime?: string;
  @IsOptional() @IsBoolean() messages?: boolean;
  @IsOptional() @IsBoolean() sound?: boolean;
  @IsOptional() @IsIn(['ask', 'auto']) shareMode?: 'ask' | 'auto';
}

export class DeviceDto {
  @Matches(/^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/) token: string;
  @IsOptional() @IsIn(['ios', 'android', 'web']) platform?: string;
}

export class TestPushDto {
  @IsIn(['friendDone', 'atRisk', 'morning']) kind: 'friendDone' | 'atRisk' | 'morning';
}
