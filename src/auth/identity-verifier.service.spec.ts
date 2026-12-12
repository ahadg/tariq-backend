import { UnauthorizedException } from '@nestjs/common';
import { SignJWT, exportJWK, generateKeyPair, type JWK } from 'jose';

// Apple and Google keys are replaced with a key made here, so tests can sign
// tokens like Apple and Google do, without the network.
type PrivateKey = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
const keys: { private?: PrivateKey; jwks: { keys: JWK[] } } = { jwks: { keys: [] } };
jest.mock('jose', () => {
  const actual = jest.requireActual('jose');
  return { ...actual, createRemoteJWKSet: () => (header: unknown, token: unknown) => actual.createLocalJWKSet(keys.jwks)(header, token) };
});

import { env } from '../config/env';
import { IdentityVerifier } from './identity-verifier.service';

const APPLE = { iss: 'https://appleid.apple.com', aud: 'com.test.tariq' };
const GOOGLE = { iss: 'https://accounts.google.com', aud: 'test-google-client.apps.googleusercontent.com' };

async function token(claims: { iss: string; aud: string; sub?: string; email?: string }, opts: { expiresIn?: string; key?: PrivateKey } = {}) {
  const jwt = new SignJWT({ email: claims.email })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setIssuer(claims.iss)
    .setAudience(claims.aud)
    .setSubject(claims.sub ?? 'user-123')
    .setIssuedAt();
  jwt.setExpirationTime(opts.expiresIn ?? '10m');
  return jwt.sign(opts.key ?? keys.private!);
}

describe('IdentityVerifier', () => {
  const verifier = new IdentityVerifier();

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    keys.private = privateKey;
    keys.jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' }] };
  });

  describe('Apple', () => {
    it('accepts a valid Apple token and returns the account', async () => {
      const id = await verifier.apple(await token({ ...APPLE, sub: 'apple-1', email: 'a@privaterelay.appleid.com' }));
      expect(id).toEqual({ provider: 'apple', subject: 'apple-1', email: 'a@privaterelay.appleid.com' });
    });

    it('rejects a token made for another app', async () => {
      await expect(verifier.apple(await token({ ...APPLE, aud: 'com.someone.else' }))).rejects.toThrow(UnauthorizedException);
    });

    it('rejects a token from another issuer', async () => {
      await expect(verifier.apple(await token({ ...APPLE, iss: 'https://evil.example.com' }))).rejects.toThrow(UnauthorizedException);
    });

    it('rejects an expired token', async () => {
      await expect(verifier.apple(await token(APPLE, { expiresIn: '-1m' }))).rejects.toThrow(UnauthorizedException);
    });

    it('rejects a token signed with a key that is not Apple\'s', async () => {
      const { privateKey } = await generateKeyPair('RS256');
      await expect(verifier.apple(await token(APPLE, { key: privateKey }))).rejects.toThrow(UnauthorizedException);
    });

    it('rejects a Google token on the Apple route', async () => {
      await expect(verifier.apple(await token(GOOGLE))).rejects.toThrow(UnauthorizedException);
    });

    it('rejects garbage', async () => {
      await expect(verifier.apple('not-a-jwt-at-all')).rejects.toThrow(UnauthorizedException);
    });

    it('refuses when Apple sign-in is not configured', async () => {
      const saved = env.appleAudiences;
      env.appleAudiences = [];
      try {
        await expect(verifier.apple(await token(APPLE))).rejects.toThrow('Apple sign-in is not configured');
      } finally {
        env.appleAudiences = saved;
      }
    });
  });

  describe('Google', () => {
    it('accepts a valid Google token', async () => {
      const id = await verifier.google(await token({ ...GOOGLE, sub: 'g-1', email: 'x@gmail.com' }));
      expect(id).toEqual({ provider: 'google', subject: 'g-1', email: 'x@gmail.com' });
    });

    it('accepts the short issuer "accounts.google.com" too', async () => {
      await expect(verifier.google(await token({ ...GOOGLE, iss: 'accounts.google.com' }))).resolves.toMatchObject({ provider: 'google' });
    });

    it('rejects a token for another client id', async () => {
      await expect(verifier.google(await token({ ...GOOGLE, aud: 'other-client' }))).rejects.toThrow(UnauthorizedException);
    });

    it('rejects an Apple token on the Google route', async () => {
      await expect(verifier.google(await token(APPLE))).rejects.toThrow(UnauthorizedException);
    });

    it('rejects an expired token', async () => {
      await expect(verifier.google(await token(GOOGLE, { expiresIn: '-1m' }))).rejects.toThrow(UnauthorizedException);
    });
  });
});
