import { BadRequestException, Controller, Get, Header, Param, ParseIntPipe, Query, UseGuards } from '@nestjs/common';
import { JwtGuard } from '../auth/jwt.guard';
import { QuranService } from './quran.service';

const surahOk = (n: number) => {
  if (n < 1 || n > 114) throw new BadRequestException('surah must be 1-114');
  return n;
};

// Quran content for the app, from our own copy. Signed-in users only: Quran
// Foundation's terms let us show their content inside the app but not offer
// it to anyone as an open data feed.
@Controller('quran')
@UseGuards(JwtGuard)
export class QuranController {
  constructor(private readonly quran: QuranService) {}

  /** GET /v1/quran/words/2?lang=ur → { lang, credit, ayahs: [[{ ar, meaning }]] } */
  @Get('words/:surah')
  @Header('Cache-Control', 'private, max-age=86400')
  words(@Param('surah', ParseIntPipe) surah: number, @Query('lang') lang?: string) {
    return this.quran.words(surahOk(surah), (lang ?? 'en').slice(0, 8));
  }

  /** GET /v1/quran/translations/urdu_junagarhi/2 → { version, credit, ayahs: [text] } */
  @Get('translations/:key/:surah')
  @Header('Cache-Control', 'private, max-age=86400')
  translation(@Param('key') key: string, @Param('surah', ParseIntPipe) surah: number) {
    return this.quran.translation(key, surahOk(surah));
  }

  @Get('status')
  status() {
    return this.quran.status();
  }
}
