import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtGuard, UserId } from '../auth/jwt.guard';
import { PlusGuard } from '../billing/plus.guard';
import { MessageDto, PageQuery } from '../social/dto';
import { ChatService } from './chat.service';

@Controller('chats')
@UseGuards(JwtGuard, PlusGuard)
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Get()
  list(@UserId() userId: string) {
    return this.chat.list(userId);
  }

  @Get(':friendId/messages')
  messages(@UserId() userId: string, @Param('friendId', ParseUUIDPipe) friendId: string, @Query() q: PageQuery) {
    return this.chat.messages(userId, friendId, q.before, q.limit);
  }

  @Post(':friendId/messages')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  send(@UserId() userId: string, @Param('friendId', ParseUUIDPipe) friendId: string, @Body() dto: MessageDto) {
    return this.chat.send(userId, friendId, dto.text);
  }

  @Post(':friendId/read')
  @HttpCode(200)
  read(@UserId() userId: string, @Param('friendId', ParseUUIDPipe) friendId: string) {
    return this.chat.markRead(userId, friendId);
  }
}
