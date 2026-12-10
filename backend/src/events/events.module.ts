import { Module } from '@nestjs/common';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';
import { SeederService } from './seeder.service';

@Module({
  controllers: [EventsController],
  providers: [EventsService, SeederService],
  exports: [SeederService],
})
export class EventsModule {}
