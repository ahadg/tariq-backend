import { Module } from '@nestjs/common';
import { BuddiesModule } from '../buddies/buddies.module';
import { UsersController } from './users.controller';

@Module({ imports: [BuddiesModule], controllers: [UsersController] })
export class UsersModule {}
