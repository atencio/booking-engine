import { Body, Controller, Delete, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ClientId } from '../common/decorators/client-id.decorator';
import { LockSeatsDto } from './dto/lock-seats.dto';
import { ReservationsService } from './reservations.service';

@Controller('reservations')
export class ReservationsController {
  constructor(private readonly reservations: ReservationsService) {}

  @Post('lock')
  @HttpCode(HttpStatus.CREATED)
  lock(@ClientId() clientId: string, @Body() dto: LockSeatsDto) {
    return this.reservations.lock(clientId, dto);
  }

  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  confirm(@ClientId() clientId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.reservations.confirm(clientId, id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async release(@ClientId() clientId: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.reservations.release(clientId, id);
  }
}
