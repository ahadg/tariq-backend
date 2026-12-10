import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtGuard, UserId } from '../auth/jwt.guard';
import { PlusGuard } from '../billing/plus.guard';
import { CommentDto, CreatePostDto, FeedQuery, ReactDto } from './dto';
import { PostsService } from './posts.service';

@Controller()
@UseGuards(JwtGuard, PlusGuard)
export class PostsController {
  constructor(private readonly posts: PostsService) {}

  @Get('posts')
  feed(@UserId() userId: string, @Query() q: FeedQuery) {
    return this.posts.feed(userId, q.scope, q.before, q.limit);
  }

  @Post('posts')
  @Throttle({ default: { limit: 10, ttl: 60 * 60_000 } })
  create(@UserId() userId: string, @Body() dto: CreatePostDto) {
    return this.posts.create(userId, dto);
  }

  @Delete('posts/:id')
  @HttpCode(204)
  remove(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.posts.remove(userId, id);
  }

  @Post('posts/:id/reactions')
  @HttpCode(200)
  react(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReactDto) {
    return this.posts.react(userId, id, dto.kind);
  }

  @Get('posts/:id/comments')
  comments(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.posts.comments(userId, id);
  }

  @Post('posts/:id/comments')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  comment(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CommentDto) {
    return this.posts.comment(userId, id, dto.text);
  }

  @Delete('comments/:id')
  @HttpCode(204)
  removeComment(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.posts.removeComment(userId, id);
  }
}
