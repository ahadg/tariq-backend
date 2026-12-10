import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { metric } from '../common/metrics';

export type PushMessage = { userId: string; title: string; body: string; data?: Record<string, unknown> };

const EXPO_URL = process.env.EXPO_PUSH_URL ?? 'https://exp.host/--/api/v2/push/send';

/** Sends Expo push notifications to all of a user's phones. */
@Injectable()
export class PushService {
  private readonly log = new Logger(PushService.name);

  constructor(private readonly prisma: PrismaService) {}

  async send(messages: PushMessage[]) {
    if (!messages.length) return;
    const userIds = [...new Set(messages.map((m) => m.userId))];
    const [devices, settings] = await Promise.all([
      this.prisma.device.findMany({ where: { userId: { in: userIds } } }),
      this.prisma.notificationSettings.findMany({ where: { userId: { in: userIds } }, select: { userId: true, sound: true } }),
    ]);
    const sound = new Map(settings.map((s) => [s.userId, s.sound]));
    const out = messages.flatMap((m) =>
      devices
        .filter((d) => d.userId === m.userId)
        .map((d) => ({
          to: d.token,
          title: m.title,
          body: m.body,
          data: m.data ?? {},
          sound: sound.get(m.userId) === false ? null : 'default',
          channelId: 'buddies',
        })),
    );

    for (let i = 0; i < out.length; i += 100) {
      const batch = out.slice(i, i + 100);
      try {
        const res = await fetch(EXPO_URL, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            ...(process.env.EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}),
          },
          body: JSON.stringify(batch),
        });
        const body = (await res.json().catch(() => ({}))) as { data?: { status: string; details?: { error?: string } }[] };
        // Forget phones that uninstalled the app or turned notifications off for good.
        const dead = (body.data ?? []).map((t, j) => (t.details?.error === 'DeviceNotRegistered' ? batch[j].to : null)).filter((t): t is string => !!t);
        const failed = (body.data ?? []).filter((t) => t.status === 'error').length;
        if (failed) metric('push.failed');
        if (dead.length) await this.prisma.device.deleteMany({ where: { token: { in: dead } } });
      } catch (e) {
        this.log.warn(`Expo push failed: ${(e as Error).message}`);
      }
    }
  }
}
