import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtGuard, UserId } from '../auth/jwt.guard';
import { PlusGuard } from '../billing/plus.guard';
import { LocationDto, NearbyQuery, SearchQuery, SuggestedQuery } from './dto';
import { PeopleService } from './people.service';

@Controller()
@UseGuards(JwtGuard, PlusGuard)
export class PeopleController {
  constructor(private readonly people: PeopleService) {}

  /** City, country and rough position for suggestions and nearby; discoverable on or off. */
  @Put('me/location')
  setLocation(@UserId() userId: string, @Body() dto: LocationDto) {
    return this.people.setLocation(userId, dto);
  }

  @Get('people/search')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  search(@UserId() userId: string, @Query() q: SearchQuery) {
    return this.people.search(userId, q.q);
  }

  @Get('people/suggested')
  suggested(@UserId() userId: string, @Query() q: SuggestedQuery) {
    return this.people.suggested(userId, q.scope, q.interest, q.limit);
  }

  @Get('people/nearby')
  nearby(@UserId() userId: string, @Query() q: NearbyQuery) {
    return this.people.nearby(userId, q.radiusKm, q.interest);
  }

  @Get('people/:id')
  profile(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.people.profile(userId, id);
  }

  /** "Send salam". */
  @Post('people/:id/request')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60 * 60_000 } })
  request(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.people.sendRequest(userId, id);
  }

  @Delete('friends/:id')
  @HttpCode(204)
  unfriend(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.people.unfriend(userId, id);
  }

  @Get('friend-requests')
  requests(@UserId() userId: string) {
    return this.people.requests(userId);
  }

  @Post('friend-requests/:id/accept')
  @HttpCode(200)
  accept(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.people.accept(userId, id);
  }

  @Delete('friend-requests/:id')
  @HttpCode(204)
  remove(@UserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.people.removeRequest(userId, id);
  }
}
