import { IsISO8601, IsOptional, IsString, Length, Matches, MaxLength, ValidateIf } from 'class-validator';

/** What the app reports about Tahajjud Station. Send it when alarms change, a
 *  night is finished, and once when the app starts. */
export class TahajjudStatusDto {
  /** Earliest Tahajjud alarm that is on, "HH:MM" (24h, the phone's time), or null for none. */
  @ValidateIf((_, v) => v !== null)
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  alarmTime: string | null;

  /** When the latest Tahajjud session was finished. */
  @IsOptional() @IsISO8601() prayedAt?: string;

  /** The city prayer times are set for. Only counted per city. */
  @IsOptional() @IsString() @MaxLength(80) city?: string;
  @IsOptional() @IsString() @Length(2, 2) country?: string;
}
