import { Module } from '@nestjs/common';
import { TasksModule } from '../tasks/tasks.module.js';
import { QaController } from './qa.controller.js';
import { QaService } from './qa.service.js';
import { SlaClockService } from './sla-clock.service.js';
import { SlaController } from './sla.controller.js';

@Module({
  imports: [TasksModule],
  controllers: [QaController, SlaController],
  providers: [QaService, SlaClockService],
  exports: [QaService, SlaClockService],
})
export class QualityModule {}
