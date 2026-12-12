import { Body, Controller, HttpCode, NotFoundException, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { env } from '../config/env';
import { EntitlementService } from '../billing/entitlement.service';
import { AuthService } from './auth.service';
import { AppleSignInDto, DevSignInDto, EmailSignInDto, EmailSignUpDto, GoogleSignInDto, RefreshDto } from './dto';
import { IdentityVerifier } from './identity-verifier.service';

@Controller('auth')
@Throttle({ default: { limit: 20, ttl: 60_000 } })
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly verify: IdentityVerifier,
    private readonly entitlements: EntitlementService,
  ) { }

  @Post('apple')
  async apple(@Body() dto: AppleSignInDto) {
    return this.auth.signIn(await this.verify.apple(dto.identityToken), dto.deviceName);
  }

  @Post('google')
  async google(@Body() dto: GoogleSignInDto) {
    return this.auth.signIn(await this.verify.google(dto.idToken), dto.deviceName);
  }

  @Post('email/signup')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  emailSignUp(@Body() dto: EmailSignUpDto) {
    return this.auth.emailSignUp(dto.email, dto.password, dto.name, dto.deviceName);
  }

  @Post('email/signin')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  emailSignIn(@Body() dto: EmailSignInDto) {
    return this.auth.emailSignIn(dto.email, dto.password, dto.deviceName);
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Body() dto: RefreshDto) {
    await this.auth.logout(dto.refreshToken);
  }

  /** Local development only (ALLOW_DEV_LOGIN=true and NODE_ENV != production). */
  @Post('dev')
  async dev(@Body() dto: DevSignInDto) {
    if (!env.allowDevLogin) throw new NotFoundException();
    const tokens = await this.auth.signIn({ provider: 'google', subject: `dev:${dto.subject}` }, 'dev');
    if (dto.plus !== undefined) await this.entitlements.setDevPlus(tokens.userId, dto.plus);
    return { ...tokens, plus: await this.entitlements.status(tokens.userId) };
  }
}
