import { Global, Module } from '@nestjs/common';
import { PostsController } from './posts.controller';
import { PostsService } from './posts.service';
import { RelationsService } from './relations.service';
import { SocialController } from './social.controller';
import { SocialService } from './social.service';

@Global()
@Module({
  controllers: [SocialController, PostsController],
  providers: [RelationsService, SocialService, PostsService],
  exports: [RelationsService],
})
export class SocialModule {}
