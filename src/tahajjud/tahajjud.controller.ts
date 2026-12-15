import { Body, Controller, Get, HttpCode, Put, UseGuards } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { JwtGuard, UserId } from '../auth/jwt.guard';
import { TahajjudStatusDto } from './dto';
import { TahajjudService } from './tahajjud.service';

@Controller('tahajjud')
@UseGuards(JwtGuard)
export class TahajjudController {
  constructor(private readonly tahajjud: TahajjudService) {}

  /** The Ummah tab: awake now, alarms tonight, prayed last night, top cities
   *  and friends with an alarm set. The app polls it once a minute. */
  @Get('community')
  @SkipThrottle()
  community(@UserId() userId: string) {
    return this.tahajjud.summary(userId);
  }

  /** "My earliest Tahajjud alarm is 03:40" / "I finished Tahajjud at ...". */
  @Put('status')
  @HttpCode(204)
  status(@UserId() userId: string, @Body() dto: TahajjudStatusDto) {
    return this.tahajjud.report(userId, dto);
  }
}
