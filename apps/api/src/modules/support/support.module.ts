import { Module } from '@nestjs/common';
import { QualityModule } from '../quality/quality.module.js';
import { TicketsController } from './tickets.controller.js';
import { TicketsRepository } from './tickets.repository.js';
import { TicketsService } from './tickets.service.js';

@Module({
  imports: [QualityModule],
  controllers: [TicketsController],
  providers: [TicketsRepository, TicketsService],
  exports: [TicketsService, TicketsRepository],
})
export class SupportModule {}
