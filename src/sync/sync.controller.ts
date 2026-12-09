import { Body, Controller, Get, HttpCode, Put, Query, UseGuards } from '@nestjs/common';
import { JwtGuard, UserId } from '../auth/jwt.guard';
import { PlusGuard } from '../billing/plus.guard';
import { SyncPullQuery, SyncPushDto } from './dto';
import { SyncService } from './sync.service';

// Cloud backup and sync for Tariq Plus. Reading stays open to any signed-in
// user, so someone whose Plus lapsed can still restore their data; writing
// needs active Plus.
@Controller('sync')
@UseGuards(JwtGuard)
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  @Get()
  pull(@UserId() userId: string, @Query() q: SyncPullQuery) {
    return this.sync.pull(userId, q.since);
  }

  @Put()
  @HttpCode(200)
  @UseGuards(PlusGuard)
  push(@UserId() userId: string, @Body() dto: SyncPushDto) {
    return this.sync.push(userId, dto.items);
  }
}
