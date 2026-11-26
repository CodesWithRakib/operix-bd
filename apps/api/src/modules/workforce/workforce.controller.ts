import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AttendanceQuerySchema,
  type AttendanceQueryDto,
  ClockInSchema,
  type ClockInDto,
  ClockOutSchema,
  type ClockOutDto,
  CorrectAttendanceSchema,
  type CorrectAttendanceDto,
  CreateLeaveSchema,
  type CreateLeaveDto,
  CreateShiftSchema,
  type CreateShiftDto,
  CreateTeamSchema,
  type CreateTeamDto,
  DecideLeaveSchema,
  type DecideLeaveDto,
  LeavesQuerySchema,
  type LeavesQueryDto,
  PutTeamMembersSchema,
  type PutTeamMembersDto,
  ShiftHandoverSchema,
  type ShiftHandoverDto,
  ShiftsQuerySchema,
  type ShiftsQueryDto,
  TeamsQuerySchema,
  type TeamsQueryDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import {
  AllowPlatformOnly,
  CurrentUser,
  RequirePermissions,
} from '../access-control/auth.decorators.js';
import { AttendanceService } from './attendance.service.js';
import { LeavesService } from './leaves.service.js';
import { ShiftsService } from './shifts.service.js';
import { TeamsService } from './teams.service.js';

@ApiTags('Workforce Teams')
@ApiBearerAuth()
@AllowPlatformOnly()
@Controller('teams')
export class TeamsController {
  constructor(@Inject(TeamsService) private readonly teamsService: TeamsService) {}

  @Get()
  @RequirePermissions('workforce.employees.read')
  @ApiOperation({ summary: 'List operational teams with members & client assignments (API-112)' })
  async listTeams(@Query(new ZodValidationPipe(TeamsQuerySchema)) query: TeamsQueryDto) {
    return this.teamsService.listTeams(query);
  }

  @Get(':teamId')
  @RequirePermissions('workforce.employees.read')
  @ApiOperation({ summary: 'Get single team detail (API-112)' })
  async getTeam(@Param('teamId') teamId: string) {
    return this.teamsService.getTeamById(teamId);
  }

  @Post()
  @RequirePermissions('workforce.employees.manage')
  @ApiOperation({ summary: 'Create operational team (API-112)' })
  async createTeam(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateTeamSchema)) body: CreateTeamDto,
    @Req() req: Request,
  ) {
    return this.teamsService.createTeam({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Put(':teamId/members')
  @RequirePermissions('workforce.employees.manage')
  @ApiOperation({ summary: 'Update team members and team-to-client assignments (API-112)' })
  async putTeamMembers(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('teamId') teamId: string,
    @Body(new ZodValidationPipe(PutTeamMembersSchema)) body: PutTeamMembersDto,
    @Req() req: Request,
  ) {
    return this.teamsService.putTeamMembers({
      principal,
      teamId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}

@ApiTags('Workforce Shifts')
@ApiBearerAuth()
@AllowPlatformOnly()
@Controller('shifts')
export class ShiftsController {
  constructor(@Inject(ShiftsService) private readonly shiftsService: ShiftsService) {}

  @Get()
  @RequirePermissions('workforce.employees.read')
  @ApiOperation({ summary: 'List employee shifts with approved-leave conflict flags (API-113)' })
  async listShifts(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(ShiftsQuerySchema)) query: ShiftsQueryDto,
  ) {
    return this.shiftsService.listShifts(principal, query);
  }

  @Post()
  @RequirePermissions('workforce.shifts.manage')
  @ApiOperation({ summary: 'Schedule employee shift (API-113)' })
  async createShift(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateShiftSchema)) body: CreateShiftDto,
    @Req() req: Request,
  ) {
    return this.shiftsService.createShift({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':shiftId/handover')
  @RequirePermissions('workforce.employees.read')
  @ApiOperation({ summary: 'Complete end-of-shift handover & reassign pending tasks/chats (API-113)' })
  async handoverShift(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('shiftId') shiftId: string,
    @Body(new ZodValidationPipe(ShiftHandoverSchema)) body: ShiftHandoverDto,
    @Req() req: Request,
  ) {
    return this.shiftsService.handoverShift({
      principal,
      shiftId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}

@ApiTags('Workforce Attendance')
@ApiBearerAuth()
@AllowPlatformOnly()
@Controller('attendance')
export class AttendanceController {
  constructor(@Inject(AttendanceService) private readonly attendanceService: AttendanceService) {}

  @Get()
  @RequirePermissions('workforce.employees.read')
  @ApiOperation({ summary: 'List attendance records (API-114)' })
  async listAttendance(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(AttendanceQuerySchema)) query: AttendanceQueryDto,
  ) {
    return this.attendanceService.listAttendance(principal, query);
  }

  @Post('clock-in')
  @RequirePermissions('workforce.employees.read')
  @ApiOperation({ summary: 'Clock in for active shift or work date (API-114)' })
  async clockIn(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(ClockInSchema)) body: ClockInDto,
    @Req() req: Request,
  ) {
    return this.attendanceService.clockIn({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post('clock-out')
  @RequirePermissions('workforce.employees.read')
  @ApiOperation({ summary: 'Clock out from open attendance record (API-114)' })
  async clockOut(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(ClockOutSchema)) body: ClockOutDto,
    @Req() req: Request,
  ) {
    return this.attendanceService.clockOut({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Patch(':attendanceId')
  @RequirePermissions('workforce.shifts.manage')
  @ApiOperation({ summary: 'Correct attendance record with mandatory audited reason (API-114)' })
  async correctAttendance(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('attendanceId') attendanceId: string,
    @Body(new ZodValidationPipe(CorrectAttendanceSchema)) body: CorrectAttendanceDto,
    @Req() req: Request,
  ) {
    return this.attendanceService.correctAttendance({
      principal,
      attendanceId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}

@ApiTags('Workforce Leaves')
@ApiBearerAuth()
@AllowPlatformOnly()
@Controller('leaves')
export class LeavesController {
  constructor(@Inject(LeavesService) private readonly leavesService: LeavesService) {}

  @Get()
  @RequirePermissions('workforce.employees.read')
  @ApiOperation({ summary: 'List leave requests (API-115)' })
  async listLeaves(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(LeavesQuerySchema)) query: LeavesQueryDto,
  ) {
    return this.leavesService.listLeaves(principal, query);
  }

  @Post()
  @RequirePermissions('workforce.employees.read')
  @ApiOperation({ summary: 'Submit leave request with date & overlap checks (API-115)' })
  async requestLeave(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateLeaveSchema)) body: CreateLeaveDto,
    @Req() req: Request,
  ) {
    return this.leavesService.requestLeave({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':leaveId/decide')
  @RequirePermissions('workforce.shifts.manage')
  @ApiOperation({ summary: 'Approve or reject leave request; blocks self-approval (API-115)' })
  async decideLeave(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('leaveId') leaveId: string,
    @Body(new ZodValidationPipe(DecideLeaveSchema)) body: DecideLeaveDto,
    @Req() req: Request,
  ) {
    return this.leavesService.decideLeave({
      principal,
      leaveId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}
