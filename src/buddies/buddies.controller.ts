import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { JwtGuard, UserId } from '../auth/jwt.guard';
import { PlusGuard } from '../billing/plus.guard';
import { BuddiesService } from './buddies.service';
import { DeedsDto, MarkDeedDto, StreakRequestDto } from './dto';

// Friend streaks are Tariq Plus only, on both sides.
@Controller()
@UseGuards(JwtGuard, PlusGuard)
export class BuddiesController {
  constructor(private readonly buddies: BuddiesService) {}

  @Get('buddies')
  list(@UserId() userId: string) {
    return this.buddies.list(userId);
  }

  /** "Keep a streak with me" on these deeds. Replaces the invite code. */
  @Post('buddies/requests')
  @HttpCode(200)
  request(@UserId() userId: string, @Body() dto: StreakRequestDto) {
    return this.buddies.requestStreak(userId, dto.friendId, dto.deeds);
  }

  @Get('buddies/requests')
  requests(@UserId() userId: string) {
    return this.buddies.streakRequests(userId);
  }

  @Post('buddies/requests/:id/accept')
  @HttpCode(200)
  acceptRequest(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.buddies.acceptStreak(userId, id);
  }

  @Delete('buddies/requests/:id')
  @HttpCode(204)
  removeRequest(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.buddies.removeStreakRequest(userId, id);
  }

  /** Older invite-code flow, kept for older app builds. */
  @Post('buddies/invites')
  invite(@UserId() userId: string, @Body() dto: DeedsDto) {
    return this.buddies.createInvite(userId, dto.deeds);
  }

  @Post('buddies/invites/:code/accept')
  @HttpCode(200)
  accept(@UserId() userId: string, @Param('code') code: string) {
    return this.buddies.acceptInvite(userId, code);
  }

  @Patch('buddies/:id')
  setDeeds(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DeedsDto) {
    return this.buddies.setDeeds(userId, id, dto.deeds);
  }

  @Delete('buddies/:id')
  @HttpCode(204)
  remove(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.buddies.remove(userId, id);
  }

  /** Called when a shared deed is done or undone. */
  @Put('deeds')
  @HttpCode(200)
  mark(@UserId() userId: string, @Body() dto: MarkDeedDto) {
    return this.buddies.mark(userId, dto.deed, dto.done, dto.day);
  }
}
