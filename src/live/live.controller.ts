import { Body, Controller, Get, HttpCode, Put, UseGuards } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { JwtGuard, UserId } from '../auth/jwt.guard';
import { HeartbeatDto } from '../social/dto';
import { LiveService } from './live.service';

@Controller('live')
export class LiveController {
  constructor(private readonly live: LiveService) {}

  /** Counts per activity and recent anonymous moments. Open to anyone and
   *  cached, so the app can show it to free users too if you decide to. */
  @Get()
  @SkipThrottle()
  summary() {
    return this.live.summary();
  }

  /** "I'm doing this now." Send when the screen opens (+1), every minute
   *  while it stays open, and { active: false } when leaving it (-1).
   *  Any signed-in user counts, Plus or not: the numbers are anonymous. */
  @Put('presence')
  @HttpCode(204)
  @UseGuards(JwtGuard)
  presence(@UserId() userId: string, @Body() dto: HeartbeatDto) {
    return this.live.heartbeat(userId, dto.activity, dto.active ?? true);
  }
}
