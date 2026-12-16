import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { JwtGuard, UserId } from '../auth/jwt.guard';
import { avatarUrl } from '../avatars/avatar-url';
import { AvatarsService } from '../avatars/avatars.service';
import { EntitlementService } from '../billing/entitlement.service';
import { BuddiesService } from '../buddies/buddies.service';
import { DeviceDto, NotificationSettingsDto, ProfileDto, TestPushDto } from '../buddies/dto';
import { isTimeZone } from '../common/time';
import { PrismaService } from '../prisma/prisma.service';
import { PushService } from '../push/push.service';
import { RedisService } from '../redis/redis.service';
import { assertClean } from '../social/word-filter';

const DEFAULT_SETTINGS = { friendDone: true, atRisk: true, atRiskTime: '21:30', morning: true, morningTime: '08:00', messages: true, sound: true, shareMode: 'ask' };

@Controller('me')
@UseGuards(JwtGuard)
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly entitlements: EntitlementService,
    private readonly push: PushService,
    private readonly buddies: BuddiesService,
    private readonly avatars: AvatarsService,
  ) {}

  @Get()
  async me(@UserId() userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, createdAt: true, displayName: true, timezone: true, avatarAt: true, identities: { select: { provider: true, email: true } } },
    });
    const { avatarAt, ...rest } = user;
    return { ...rest, avatarUrl: avatarUrl(user.id, avatarAt), plus: await this.entitlements.status(userId) };
  }

  /** Name buddies see, and the phone's time zone (send it on every launch). */
  @Put('profile')
  async profile(@UserId() userId: string, @Body() dto: ProfileDto) {
    if (dto.timezone && !isTimeZone(dto.timezone)) throw new BadRequestException('Unknown time zone');
    assertClean(dto.displayName);
    return this.prisma.user.update({
      where: { id: userId },
      data: { displayName: dto.displayName?.trim(), timezone: dto.timezone },
      select: { id: true, displayName: true, timezone: true },
    });
  }

  @Get('notifications')
  async getSettings(@UserId() userId: string) {
    const s = await this.prisma.notificationSettings.findUnique({ where: { userId } });
    return s ? strip(s) : DEFAULT_SETTINGS;
  }

  @Put('notifications')
  async setSettings(@UserId() userId: string, @Body() dto: NotificationSettingsDto) {
    const s = await this.prisma.notificationSettings.upsert({ where: { userId }, create: { userId, ...dto }, update: dto });
    return strip(s);
  }

  /** Sends one of the buddy notifications to your own phones now, to try it. */
  @Post('notifications/test')
  @HttpCode(200)
  async test(@UserId() userId: string, @Body() dto: TestPushDto) {
    const { timezone } = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
    const msg =
      dto.kind === 'friendDone'
        ? { userId, title: 'Zayd finished tasbih today', body: 'Your turn: keep your 6-day tasbih streak going.', data: { type: 'friendDone', test: true } }
        : dto.kind === 'atRisk'
          ? ((await this.buddies.atRiskFor(userId, timezone, true)) ?? { userId, title: 'Your streak is waiting', body: 'Your 6-day tasbih streak with Zayd ends at midnight. Neither of you has done it yet.', data: { type: 'atRisk', test: true } })
          : await this.buddies.morningFor(userId, timezone, true);
    await this.push.send(msg ? [msg] : []);
    return { sent: !!msg, ...msg };
  }

  @Post('devices')
  @HttpCode(204)
  async addDevice(@UserId() userId: string, @Body() dto: DeviceDto) {
    await this.prisma.device.upsert({ where: { token: dto.token }, create: { token: dto.token, userId, platform: dto.platform }, update: { userId, platform: dto.platform } });
  }

  @Delete('devices/:token')
  @HttpCode(204)
  async removeDevice(@UserId() userId: string, @Param('token') token: string) {
    await this.prisma.device.deleteMany({ where: { token, userId } });
  }

  /** Deletes the account and all its data (required by the App Store).
   *  It does not cancel a store subscription; the person does that in the store. */
  @Delete()
  @HttpCode(204)
  async remove(@UserId() userId: string) {
    await this.prisma.user.delete({ where: { id: userId } });
    await this.avatars.remove(userId).catch(() => {});
    await this.redis.del(`plus:${userId}`).catch(() => {});
  }
}

const strip = ({ userId: _u, updatedAt: _t, ...rest }: Record<string, unknown>) => rest;
