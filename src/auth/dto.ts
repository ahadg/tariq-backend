import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class AppleSignInDto {
  @IsString() @MinLength(10) identityToken: string;
  @IsOptional() @IsString() @MaxLength(80) deviceName?: string;
}

export class GoogleSignInDto {
  @IsString() @MinLength(10) idToken: string;
  @IsOptional() @IsString() @MaxLength(80) deviceName?: string;
}

export class RefreshDto {
  @IsString() @MinLength(20) refreshToken: string;
}

export class DevSignInDto {
  @IsString() @MinLength(1) @MaxLength(80) subject: string;
  /** Dev only: give this user Tariq Plus that never expires. */
  @IsOptional() @IsBoolean() plus?: boolean;
}
