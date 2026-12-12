import { Global, Module } from '@nestjs/common';
import { PeopleController } from './people.controller';
import { PeopleService } from './people.service';
import { PostsController } from './posts.controller';
import { PostsService } from './posts.service';
import { RelationsService } from './relations.service';
import { SocialController } from './social.controller';
import { SocialService } from './social.service';

@Global()
@Module({
  controllers: [SocialController, PostsController, PeopleController],
  providers: [RelationsService, SocialService, PostsService, PeopleService],
  exports: [RelationsService],
})
export class SocialModule {}
