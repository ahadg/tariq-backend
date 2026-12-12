import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { IdentityVerifier } from '../src/auth/identity-verifier.service';
import { env } from '../src/config/env';
import { PrismaService } from '../src/prisma/prisma.service';

// Runs the real API (routes, guards, validation, Postgres, Redis). Only the
// Apple/Google token check is replaced: any token "apple:<id>" or "google:<id>" passes.
const fakeVerifier = {
  apple: async (t: string) => {
    if (!t.startsWith('apple:')) throw new (require('@nestjs/common').UnauthorizedException)('Invalid Apple token');
    return { provider: 'apple' as const, subject: `e2e-${t.slice(6)}`, email: `${t.slice(6)}@privaterelay.appleid.com` };
  },
  google: async (t: string) => {
    if (!t.startsWith('google:')) throw new (require('@nestjs/common').UnauthorizedException)('Invalid Google token');
    return { provider: 'google' as const, subject: `e2e-${t.slice(7)}` };
  },
};

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = Date.now().toString(36);
  const createdUsers = new Set<string>();
  const api = () => request(app.getHttpServer());
  const track = <T extends { body: { userId?: string } }>(res: T) => {
    if (res.body.userId) createdUsers.add(res.body.userId);
    return res;
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(IdentityVerifier).useValue(fakeVerifier).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('v1', { exclude: ['health'] });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: [...createdUsers] } } });
    await app.close();
  });

  describe('POST /v1/auth/apple and /google', () => {
    it('signs in with Apple and returns tokens', async () => {
      const res = track(await api().post('/v1/auth/apple').send({ identityToken: `apple:${run}-a`, deviceName: 'iPhone' }).expect(201));
      expect(res.body).toEqual({ accessToken: expect.any(String), refreshToken: expect.any(String), userId: expect.any(String) });
    });

    it('returns the same user when the same Apple account signs in again', async () => {
      const a = track(await api().post('/v1/auth/apple').send({ identityToken: `apple:${run}-same` }).expect(201));
      const b = track(await api().post('/v1/auth/apple').send({ identityToken: `apple:${run}-same` }).expect(201));
      expect(b.body.userId).toBe(a.body.userId);
    });

    it('signs in with Google', async () => {
      track(await api().post('/v1/auth/google').send({ idToken: `google:${run}-g` }).expect(201));
    });

    it('rejects a bad Apple token with 401', async () => {
      await api().post('/v1/auth/apple').send({ identityToken: 'forged-token-xyz' }).expect(401);
    });

    it('rejects a missing token with 400', async () => {
      const res = await api().post('/v1/auth/apple').send({}).expect(400);
      expect(JSON.stringify(res.body.message)).toContain('identityToken');
    });

    it('rejects a too-long device name with 400', async () => {
      await api().post('/v1/auth/apple').send({ identityToken: `apple:${run}-x`, deviceName: 'x'.repeat(81) }).expect(400);
    });
  });

  describe('tokens', () => {
    it('opens /v1/me with the access token, and refuses without it', async () => {
      const s = track(await api().post('/v1/auth/apple').send({ identityToken: `apple:${run}-me` }));
      const me = await api().get('/v1/me').set('authorization', `Bearer ${s.body.accessToken}`).expect(200);
      expect(me.body.id).toBe(s.body.userId);
      expect(me.body.identities).toEqual([{ provider: 'apple', email: `${run}-me@privaterelay.appleid.com` }]);
      await api().get('/v1/me').expect(401);
      await api().get('/v1/me').set('authorization', 'Bearer nonsense').expect(401);
    });

    it('refresh gives a new pair; the new access token works', async () => {
      const s = track(await api().post('/v1/auth/apple').send({ identityToken: `apple:${run}-r` }));
      const r = await api().post('/v1/auth/refresh').send({ refreshToken: s.body.refreshToken }).expect(200);
      expect(r.body.refreshToken).not.toBe(s.body.refreshToken);
      await api().get('/v1/me').set('authorization', `Bearer ${r.body.accessToken}`).expect(200);
    });

    it('reusing an old refresh token signs the user out everywhere (403)', async () => {
      const s = track(await api().post('/v1/auth/apple').send({ identityToken: `apple:${run}-reuse` }));
      const r = await api().post('/v1/auth/refresh').send({ refreshToken: s.body.refreshToken }).expect(200);
      await api().post('/v1/auth/refresh').send({ refreshToken: s.body.refreshToken }).expect(403);
      await api().post('/v1/auth/refresh').send({ refreshToken: r.body.refreshToken }).expect(403);
    });

    it('rejects an unknown refresh token with 401', async () => {
      await api().post('/v1/auth/refresh').send({ refreshToken: 'x'.repeat(43) }).expect(401);
    });

    it('logout ends the session; its refresh token stops working', async () => {
      const s = track(await api().post('/v1/auth/google').send({ idToken: `google:${run}-out` }));
      await api().post('/v1/auth/logout').send({ refreshToken: s.body.refreshToken }).expect(204);
      await api().post('/v1/auth/refresh').send({ refreshToken: s.body.refreshToken }).expect(403);
    });
  });

  describe('email and password', () => {
    const email = `${run}@example.com`;

    it('signs up, then signs in with any letter case of the email', async () => {
      track(await api().post('/v1/auth/email/signup').send({ email, password: 'correct horse', name: 'Zayd' }).expect(201));
      const res = await api().post('/v1/auth/email/signin').send({ email: email.toUpperCase(), password: 'correct horse' }).expect(200);
      expect(res.body.accessToken).toEqual(expect.any(String));
    });

    it('refuses a second account with the same email (409)', async () => {
      await api().post('/v1/auth/email/signup').send({ email, password: 'another one' }).expect(409);
    });

    it('gives the same 401 for a wrong password and an unknown email', async () => {
      const a = await api().post('/v1/auth/email/signin').send({ email, password: 'wrong password' }).expect(401);
      const b = await api().post('/v1/auth/email/signin').send({ email: `nobody-${email}`, password: 'correct horse' }).expect(401);
      expect(a.body.message).toBe(b.body.message);
    });

    it('needs a real email and a password of 8 or more characters (400)', async () => {
      await api().post('/v1/auth/email/signup').send({ email: 'not-an-email', password: 'long enough' }).expect(400);
      await api().post('/v1/auth/email/signup').send({ email: `short-${email}`, password: 'short' }).expect(400);
    });
  });

  describe('POST /v1/auth/dev', () => {
    it('signs in a test user without Plus by default', async () => {
      const res = track(await api().post('/v1/auth/dev').send({ subject: `${run}-free` }).expect(201));
      expect(res.body.plus).toEqual({ active: false, expiresAt: null });
    });

    it('gives Plus with plus: true', async () => {
      const res = track(await api().post('/v1/auth/dev').send({ subject: `${run}-plus`, plus: true }).expect(201));
      expect(res.body.plus).toEqual({ active: true, expiresAt: null });
    });

    it('takes the dev Plus away again with plus: false', async () => {
      track(await api().post('/v1/auth/dev').send({ subject: `${run}-switch`, plus: true }).expect(201));
      const res = await api().post('/v1/auth/dev').send({ subject: `${run}-switch`, plus: false }).expect(201);
      expect(res.body.plus).toEqual({ active: false, expiresAt: null });
      const again = await api().post('/v1/auth/dev').send({ subject: `${run}-switch` }).expect(201);
      expect(again.body.plus.active).toBe(false);
    });

    it('is switched off (404) when ALLOW_DEV_LOGIN is off', async () => {
      env.allowDevLogin = false;
      try {
        await api().post('/v1/auth/dev').send({ subject: `${run}-off`, plus: true }).expect(404);
      } finally {
        env.allowDevLogin = true;
      }
    });
  });
});
