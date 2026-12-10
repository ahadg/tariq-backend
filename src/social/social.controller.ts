import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { JwtGuard, UserId } from '../auth/jwt.guard';
import { PlusGuard } from '../billing/plus.guard';
import { PublicProfileDto, ReportDto } from './dto';
import { SocialService } from './social.service';

@Controller()
@UseGuards(JwtGuard, PlusGuard)
export class SocialController {
  constructor(private readonly social: SocialService) {}

  /** What friends see on your profile. */
  @Put('me/public')
  setPublic(@UserId() userId: string, @Body() dto: PublicProfileDto) {
    return this.social.setPublicProfile(userId, dto);
  }

  @Get('friends/:id')
  friend(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.social.friendProfile(userId, id);
  }

  @Get('blocks')
  blocks(@UserId() userId: string) {
    return this.social.blocked(userId);
  }

  @Post('users/:id/block')
  @HttpCode(204)
  block(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.social.block(userId, id);
  }

  @Delete('users/:id/block')
  @HttpCode(204)
  unblock(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.social.unblock(userId, id);
  }

  @Post('reports')
  report(@UserId() userId: string, @Body() dto: ReportDto) {
    return this.social.report(userId, dto);
  }
}
