import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Put, Res, UseGuards } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { IsString, MaxLength } from 'class-validator';
import type { Response } from 'express';
import { JwtGuard, UserId } from '../auth/jwt.guard';
import { AvatarsService, MAX_AVATAR_BYTES } from './avatars.service';

export class AvatarDto {
  /** base64 JPEG / PNG / WebP (a data: URL is fine too). */
  @IsString() @MaxLength(Math.ceil((MAX_AVATAR_BYTES * 4) / 3) + 100) image!: string;
}

@Controller()
export class AvatarsController {
  constructor(private readonly avatars: AvatarsService) {}

  /** Upload or replace your profile picture. Answers { avatarUrl }. */
  @Put('me/avatar')
  @UseGuards(JwtGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  upload(@UserId() userId: string, @Body() dto: AvatarDto) {
    return this.avatars.save(userId, dto.image);
  }

  /** Back to the default avatar. */
  @Delete('me/avatar')
  @UseGuards(JwtGuard)
  @HttpCode(204)
  async remove(@UserId() userId: string) {
    await this.avatars.remove(userId, true);
  }

  /** The picture itself. No sign-in, so <Image> can load it; the URL has the
   *  user's random id and a version, and changes on every upload. */
  @Get('avatars/:id')
  @SkipThrottle()
  async get(@Param('id', new ParseUUIDPipe()) id: string, @Res() res: Response) {
    const img = await this.avatars.read(id);
    if (!img) throw new NotFoundException();
    res.set({
      'Content-Type': img.type,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(img.buf);
  }
}
