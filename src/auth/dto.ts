import { IsBoolean, IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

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
  /** Dev only: true gives this user Tariq Plus that never expires, false takes it away. Left out, nothing changes. */
  @IsOptional() @IsBoolean() plus?: boolean;
}

export class EmailSignUpDto {
  @IsEmail() @MaxLength(254) email: string;
  @IsString() @MinLength(8) @MaxLength(128) password: string;
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(80) deviceName?: string;
}

export class EmailSignInDto {
  @IsEmail() @MaxLength(254) email: string;
  @IsString() @MinLength(1) @MaxLength(128) password: string;
  @IsOptional() @IsString() @MaxLength(80) deviceName?: string;
}
