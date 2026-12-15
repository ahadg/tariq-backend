import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env } from '../config/env';
import type { PrismaService } from '../prisma/prisma.service';
import { AvatarsService, MAX_AVATAR_BYTES, sniff } from './avatars.service';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const id = '6b1f9a3e-2c4d-4e5f-8a9b-0c1d2e3f4a5b';

describe('AvatarsService', () => {
  let dir: string;
  let avatarAt: Date | null = null;
  const prisma = { user: { update: async ({ data }: any) => ((avatarAt = data.avatarAt), { id, avatarAt }) } } as unknown as PrismaService;
  const svc = new AvatarsService(prisma);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'avatars-'));
    (env as { avatarDir: string }).avatarDir = dir;
    avatarAt = null;
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('knows JPEG, PNG and WebP, and nothing else', () => {
    expect(sniff(JPEG)).toBe('image/jpeg');
    expect(sniff(PNG)).toBe('image/png');
    expect(sniff(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniff(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
  });

  it('saves a picture, gives a versioned url, and serves it back', async () => {
    const r = await svc.save(id, `data:image/jpeg;base64,${JPEG.toString('base64')}`);
    expect(r.avatarUrl).toBe(`/v1/avatars/${id}?v=${avatarAt!.getTime()}`);
    const img = await svc.read(id);
    expect(img?.type).toBe('image/jpeg');
    expect(img?.buf.equals(JPEG)).toBe(true);
  });

  it('refuses files that are not pictures, or too large', async () => {
    await expect(svc.save(id, Buffer.from('hello').toString('base64'))).rejects.toBeInstanceOf(BadRequestException);
    const big = Buffer.concat([JPEG, Buffer.alloc(MAX_AVATAR_BYTES)]);
    await expect(svc.save(id, big.toString('base64'))).rejects.toBeInstanceOf(PayloadTooLargeException);
    expect(await svc.read(id)).toBeNull();
  });

  it('goes back to the default avatar on remove', async () => {
    await svc.save(id, PNG.toString('base64'));
    await svc.remove(id, true);
    expect(avatarAt).toBeNull();
    expect(await svc.read(id)).toBeNull();
  });
});
