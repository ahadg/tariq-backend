import { BadRequestException, Injectable, PayloadTooLargeException } from '@nestjs/common';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { avatarUrl } from './avatar-url';

/** Largest picture accepted. The app sends a 512 px JPEG, usually 40-120 KB. */
export const MAX_AVATAR_BYTES = 1024 * 1024;

/** What the first bytes say the file is. Only these three are accepted. */
export function sniff(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/**
 * Profile pictures, one file per user in AVATAR_DIR (a Docker volume in
 * production). The app crops and resizes to 512x512 before uploading; the
 * server only accepts small JPEG, PNG or WebP files.
 */
@Injectable()
export class AvatarsService {
  constructor(private readonly prisma: PrismaService) {}

  private file(userId: string) {
    return join(env.avatarDir, userId);
  }

  /** `image` is base64, with or without a "data:image/...;base64," prefix. */
  async save(userId: string, image: string) {
    const buf = Buffer.from(image.replace(/^data:[^,]*,/, ''), 'base64');
    if (buf.length > MAX_AVATAR_BYTES) throw new PayloadTooLargeException('The picture is too large (1 MB at most)');
    if (!sniff(buf)) throw new BadRequestException('Send a JPEG, PNG or WebP picture');
    await mkdir(env.avatarDir, { recursive: true });
    const tmp = `${this.file(userId)}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, buf);
    await rename(tmp, this.file(userId)); // atomic: readers never see half a file
    const u = await this.prisma.user.update({ where: { id: userId }, data: { avatarAt: new Date() }, select: { id: true, avatarAt: true } });
    return { avatarUrl: avatarUrl(u.id, u.avatarAt) };
  }

  /** Back to the default avatar. Also used when an account is deleted. */
  async remove(userId: string, keepRow = false) {
    await rm(this.file(userId), { force: true });
    if (keepRow) await this.prisma.user.update({ where: { id: userId }, data: { avatarAt: null } });
  }

  /** The picture's bytes and type, or null if this user has none. */
  async read(userId: string) {
    const buf = await readFile(this.file(userId)).catch(() => null);
    const type = buf && sniff(buf);
    return buf && type ? { buf, type } : null;
  }
}
