import { Module } from '@nestjs/common';
import { BuddiesController } from './buddies.controller';
import { BuddiesScheduler } from './buddies.scheduler';
import { BuddiesService } from './buddies.service';

@Module({ controllers: [BuddiesController], providers: [BuddiesService, BuddiesScheduler], exports: [BuddiesService] })
export class BuddiesModule {}
