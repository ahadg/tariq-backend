import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomUUID } from 'node:crypto';
import type { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

/** A tiny in-memory stand-in for the three tables AuthService uses. */
function fakePrisma() {
  const users: { id: string }[] = [];
  const identities: { id: string; userId: string; provider: string; subject: string; email?: string | null }[] = [];
  const tokens: { id: string; userId: string; tokenHash: string; deviceName?: string | null; expiresAt: Date; revokedAt: Date | null }[] = [];
  const match = (row: Record<string, any>, where: Record<string, any>) => Object.entries(where).every(([k, v]) => row[k] === v);
  const prisma = {
    identity: {
      findUnique: async ({ where }: any) => identities.find((i) => i.provider === where.provider_subject.provider && i.subject === where.provider_subject.subject) ?? null,
      update: async ({ where, data }: any) => Object.assign(identities.find((i) => i.id === where.id)!, data),
    },
    user: {
      create: async ({ data }: any) => {
        const user = { id: randomUUID() };
        users.push(user);
        const i = data.identities.create;
        identities.push({ id: randomUUID(), userId: user.id, provider: i.provider, subject: i.subject, email: i.email });
        return user;
      },
    },
    refreshToken: {
      create: async ({ data }: any) => {
        const row = { id: randomUUID(), revokedAt: null, ...data };
        tokens.push(row);
        return row;
      },
      findUnique: async ({ where }: any) => tokens.find((t) => t.tokenHash === where.tokenHash) ?? null,
      update: async ({ where, data }: any) => Object.assign(tokens.find((t) => t.id === where.id)!, data),
      updateMany: async ({ where, data }: any) => {
        const rows = tokens.filter((t) => match(t, where));
        rows.forEach((t) => Object.assign(t, data));
        return { count: rows.length };
      },
    },
  };
  return { prisma: prisma as unknown as PrismaService, users, identities, tokens };
}

const SECRET = 'unit-test-secret-0123456789-abcdefghij';
const apple = (subject = 'apple-1', email?: string) => ({ provider: 'apple' as const, subject, email });

describe('AuthService', () => {
  let db: ReturnType<typeof fakePrisma>;
  let jwt: JwtService;
  let auth: AuthService;

  beforeEach(() => {
    db = fakePrisma();
    jwt = new JwtService({ secret: SECRET, signOptions: { expiresIn: '15m' } });
    auth = new AuthService(db.prisma, jwt);
  });

  describe('signIn', () => {
    it('creates a user on first sign-in and returns working tokens', async () => {
      const t = await auth.signIn(apple(), 'iPhone');
      expect(db.users).toHaveLength(1);
      expect(t.userId).toBe(db.users[0].id);
      expect((await jwt.verifyAsync(t.accessToken)).sub).toBe(t.userId);
      expect(t.refreshToken.length).toBeGreaterThanOrEqual(40);
      expect(db.tokens[0].deviceName).toBe('iPhone');
    });

    it('signs the same account into the same user every time', async () => {
      const a = await auth.signIn(apple('same'));
      const b = await auth.signIn(apple('same'));
      expect(b.userId).toBe(a.userId);
      expect(db.users).toHaveLength(1);
    });

    it('keeps Apple and Google accounts with the same id apart', async () => {
      const a = await auth.signIn(apple('123'));
      const g = await auth.signIn({ provider: 'google', subject: '123' });
      expect(g.userId).not.toBe(a.userId);
    });

    it('updates the stored email when the provider sends a new one', async () => {
      await auth.signIn(apple('e', 'old@example.com'));
      await auth.signIn(apple('e', 'new@example.com'));
      expect(db.identities[0].email).toBe('new@example.com');
    });

    it('stores only a hash of the refresh token', async () => {
      const t = await auth.signIn(apple());
      expect(db.tokens[0].tokenHash).toBe(createHash('sha256').update(t.refreshToken).digest('hex'));
      expect(JSON.stringify(db.tokens)).not.toContain(t.refreshToken);
    });
  });

  describe('refresh', () => {
    it('swaps a refresh token for a new pair and retires the old one', async () => {
      const first = await auth.signIn(apple());
      const second = await auth.refresh(first.refreshToken);
      expect(second.userId).toBe(first.userId);
      expect(second.refreshToken).not.toBe(first.refreshToken);
      expect(db.tokens[0].revokedAt).toBeInstanceOf(Date);
      await expect(auth.refresh(second.refreshToken)).resolves.toMatchObject({ userId: first.userId });
    });

    it('keeps the device name across refreshes', async () => {
      const t = await auth.signIn(apple(), 'Pixel');
      await auth.refresh(t.refreshToken);
      expect(db.tokens[1].deviceName).toBe('Pixel');
    });

    it('treats a reused token as stolen and signs the user out everywhere', async () => {
      const phone = await auth.signIn(apple(), 'phone');
      const tablet = await auth.signIn(apple(), 'tablet');
      const rotated = await auth.refresh(phone.refreshToken);

      await expect(auth.refresh(phone.refreshToken)).rejects.toThrow(ForbiddenException);
      // every session of that user is now dead
      await expect(auth.refresh(rotated.refreshToken)).rejects.toThrow(ForbiddenException);
      await expect(auth.refresh(tablet.refreshToken)).rejects.toThrow(ForbiddenException);
      expect(db.tokens.every((t) => t.revokedAt)).toBe(true);
    });

    it('does not touch other users when one user is signed out everywhere', async () => {
      const victim = await auth.signIn(apple('victim'));
      const other = await auth.signIn(apple('other'));
      await auth.refresh(victim.refreshToken);
      await expect(auth.refresh(victim.refreshToken)).rejects.toThrow(ForbiddenException);
      await expect(auth.refresh(other.refreshToken)).resolves.toMatchObject({ userId: other.userId });
    });

    it('rejects an unknown token', async () => {
      await expect(auth.refresh('made-up-token-made-up-token-made-up')).rejects.toThrow(UnauthorizedException);
    });

    it('rejects an expired token', async () => {
      const t = await auth.signIn(apple());
      db.tokens[0].expiresAt = new Date(Date.now() - 1000);
      await expect(auth.refresh(t.refreshToken)).rejects.toThrow('Refresh token expired');
    });
  });

  describe('logout', () => {
    it('retires the refresh token so it cannot be used again', async () => {
      const t = await auth.signIn(apple());
      await auth.logout(t.refreshToken);
      expect(db.tokens[0].revokedAt).toBeInstanceOf(Date);
      await expect(auth.refresh(t.refreshToken)).rejects.toThrow();
    });

    it('only signs out that one device', async () => {
      const phone = await auth.signIn(apple(), 'phone');
      const tablet = await auth.signIn(apple(), 'tablet');
      await auth.logout(phone.refreshToken);
      await expect(auth.refresh(tablet.refreshToken)).resolves.toBeDefined();
    });

    it('does nothing for an unknown token', async () => {
      await expect(auth.logout('unknown-unknown-unknown-unknown')).resolves.toBeUndefined();
    });
  });
});
