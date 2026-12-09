import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { env } from '../config/env';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { IdentityVerifier } from './identity-verifier.service';
import { JwtGuard } from './jwt.guard';

@Global()
@Module({
  imports: [JwtModule.register({ secret: env.jwtSecret, signOptions: { expiresIn: env.accessTokenTtl as any } })],
  controllers: [AuthController],
  providers: [AuthService, IdentityVerifier, JwtGuard],
  exports: [AuthService, JwtGuard, JwtModule],
})
export class AuthModule {}
