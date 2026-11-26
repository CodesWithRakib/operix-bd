import { Module } from '@nestjs/common';
import { AttendanceService } from './attendance.service.js';
import { EmployeesController } from './employees.controller.js';
import { EmployeesService } from './employees.service.js';
import { LeavesService } from './leaves.service.js';
import { ShiftsService } from './shifts.service.js';
import { TeamsService } from './teams.service.js';
import {
  AttendanceController,
  LeavesController,
  ShiftsController,
  TeamsController,
} from './workforce.controller.js';

@Module({
  controllers: [
    EmployeesController,
    TeamsController,
    ShiftsController,
    AttendanceController,
    LeavesController,
  ],
  providers: [
    EmployeesService,
    TeamsService,
    ShiftsService,
    AttendanceService,
    LeavesService,
  ],
  exports: [
    EmployeesService,
    TeamsService,
    ShiftsService,
    AttendanceService,
    LeavesService,
  ],
})
export class WorkforceModule {}
