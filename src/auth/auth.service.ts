import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes } from 'node:crypto';
import { env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import type { VerifiedIdentity } from './identity-verifier.service';

const DAY = 24 * 60 * 60 * 1000;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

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
