import { Module } from '@nestjs/common';
import { TahajjudController } from './tahajjud.controller';
import { TahajjudService } from './tahajjud.service';

@Module({ controllers: [TahajjudController], providers: [TahajjudService] })
export class TahajjudModule {}
