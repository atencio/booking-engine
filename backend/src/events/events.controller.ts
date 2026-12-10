import { Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ClientId } from '../common/decorators/client-id.decorator';
import { EventsService } from './events.service';

@Controller('events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get()
  list() {
    return this.events.list();
  }

  @Get(':id')
  getSeatMap(@Param('id', ParseUUIDPipe) id: string, @ClientId() clientId: string) {
    return this.events.getSeatMap(id, clientId);
  }

  @Post(':id/reset')
  @HttpCode(HttpStatus.OK)
  reset(@Param('id', ParseUUIDPipe) id: string) {
    return this.events.reset(id);
  }
}
