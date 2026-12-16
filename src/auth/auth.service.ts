import { ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes } from 'node:crypto';
import { env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import type { VerifiedIdentity } from './identity-verifier.service';
import { hashPassword, verifyPassword } from './password';
import { assertClean } from '../social/word-filter';

const DAY = 24 * 60 * 60 * 1000;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

const normalizeEmail = (email: string) => email.trim().toLowerCase();
const EMAIL_TAKEN = 'An account with this email already exists. Sign in instead.';

export type Tokens = { accessToken: string; refreshToken: string; userId: string };

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  /** Finds the user for this Apple/Google account, creating one on first sign-in. */
  async signIn(identity: VerifiedIdentity, deviceName?: string): Promise<Tokens> {
    const existing = await this.prisma.identity.findUnique({
      where: { provider_subject: { provider: identity.provider, subject: identity.subject } },
    });
    let userId = existing?.userId;
    if (!userId) {
      const user = await this.prisma.user.create({
        data: { identities: { create: { provider: identity.provider, subject: identity.subject, email: identity.email } } },
      });
      userId = user.id;
    } else if (identity.email && identity.email !== existing!.email) {
      await this.prisma.identity.update({ where: { id: existing!.id }, data: { email: identity.email } });
    }
    return this.issue(userId, deviceName);
  }

  /** New account with email and password. The address isn't verified yet. */
  async emailSignUp(email: string, password: string, name?: string, deviceName?: string): Promise<Tokens> {
    assertClean(name);
    const subject = normalizeEmail(email);
    const taken = await this.prisma.identity.findUnique({ where: { provider_subject: { provider: 'email', subject } } });
    if (taken) throw new ConflictException(EMAIL_TAKEN);
    const passwordHash = await hashPassword(password);
    const user = await this.prisma.user
      .create({ data: { displayName: name?.trim() || null, identities: { create: { provider: 'email', subject, email: subject, passwordHash } } } })
      .catch((e: { code?: string }) => {
        if (e?.code === 'P2002') throw new ConflictException(EMAIL_TAKEN);
        throw e;
      });
    return this.issue(user.id, deviceName);
  }

  /** Same answer for an unknown email and a wrong password, so nobody can
   *  find out which addresses have an account. */
  async emailSignIn(email: string, password: string, deviceName?: string): Promise<Tokens> {
    const identity = await this.prisma.identity.findUnique({ where: { provider_subject: { provider: 'email', subject: normalizeEmail(email) } } });
    const ok = await verifyPassword(password, identity?.passwordHash ?? null);
    if (!identity || !ok) throw new UnauthorizedException('Wrong email or password');
    return this.issue(identity.userId, deviceName);
  }

  /** Swaps a refresh token for a new pair. A reused (already rotated) token
   *  means it was probably stolen, so every session of that user is ended. */
  async refresh(refreshToken: string): Promise<Tokens> {
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: hash(refreshToken) } });
    if (!row) throw new UnauthorizedException('Unknown refresh token');
    if (row.revokedAt) {
      await this.revokeAll(row.userId);
      throw new ForbiddenException('Refresh token was already used; signed out everywhere');
    }
    if (row.expiresAt < new Date()) throw new UnauthorizedException('Refresh token expired');
    await this.prisma.refreshToken.update({ where: { id: row.id }, data: { revokedAt: new Date() } });
    return this.issue(row.userId, row.deviceName ?? undefined);
  }

  async logout(refreshToken: string) {
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: hash(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  revokeAll(userId: string) {
    return this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private async issue(userId: string, deviceName?: string): Promise<Tokens> {
    const refreshToken = randomBytes(32).toString('base64url');
    await this.prisma.refreshToken.create({
      data: { userId, tokenHash: hash(refreshToken), deviceName, expiresAt: new Date(Date.now() + env.refreshTokenDays * DAY) },
    });
    const accessToken = await this.jwt.signAsync({ sub: userId });
    return { accessToken, refreshToken, userId };
  }
}
