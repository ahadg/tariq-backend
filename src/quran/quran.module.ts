import { Module } from '@nestjs/common';
import { QuranController } from './quran.controller';
import { QuranService } from './quran.service';
import { QuranSyncService } from './quran-sync.service';

@Module({ controllers: [QuranController], providers: [QuranService, QuranSyncService] })
export class QuranModule {}
