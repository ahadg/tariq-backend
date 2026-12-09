import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDefined, IsInt, IsISO8601, IsOptional, Matches, Min, ValidateNested } from 'class-validator';

/** Same names as the app's AsyncStorage keys, e.g. "tariq.goals.v1". */
export const SYNC_KEY = /^tariq\.[A-Za-z][A-Za-z0-9]{0,40}\.v\d{1,3}$/;

export class SyncPushItem {
  @Matches(SYNC_KEY) key: string;
  /** The version this change was made on; 0 when the key is new on the server. */
  @IsInt() @Min(0) baseVersion: number;
  @IsDefined() data: unknown;
}

export class SyncPushDto {
  @IsArray() @ArrayMaxSize(32) @ValidateNested({ each: true }) @Type(() => SyncPushItem)
  items: SyncPushItem[];
}

export class SyncPullQuery {
  @IsOptional() @IsISO8601() since?: string;
}
