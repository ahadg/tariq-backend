import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { env } from '../config/env';

export type VerifiedIdentity = { provider: 'apple' | 'google'; subject: string; email?: string };

const appleKeys = createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys'));
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

// Checks the signed token the app got from Sign in with Apple / Google.
// The keys are fetched from Apple and Google and cached by jose.
@Injectable()
export class IdentityVerifier {
  async apple(identityToken: string): Promise<VerifiedIdentity> {
    if (!env.appleAudiences.length) throw new UnauthorizedException('Apple sign-in is not configured');
    try {
      const { payload } = await jwtVerify(identityToken, appleKeys, {
        issuer: 'https://appleid.apple.com',
        audience: env.appleAudiences,
      });
      return { provider: 'apple', subject: String(payload.sub), email: payload.email as string | undefined };
    } catch {
      throw new UnauthorizedException('Invalid Apple token');
    }
  }

  async google(idToken: string): Promise<VerifiedIdentity> {
    if (!env.googleAudiences.length) throw new UnauthorizedException('Google sign-in is not configured');
    try {
      const { payload } = await jwtVerify(idToken, googleKeys, {
        issuer: ['https://accounts.google.com', 'accounts.google.com'],
        audience: env.googleAudiences,
      });
      return { provider: 'google', subject: String(payload.sub), email: payload.email as string | undefined };
    } catch {
      throw new UnauthorizedException('Invalid Google token');
    }
  }
}
