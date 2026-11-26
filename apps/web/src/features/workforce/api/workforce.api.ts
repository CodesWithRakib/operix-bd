import type {
  AttendanceDto,
  AttendanceQueryDto,
  ClockInDto,
  ClockOutDto,
  CorrectAttendanceDto,
  CreateEmployeeDto,
  CreateEmployeeResponseDto,
  CreateLeaveDto,
  CreateShiftDto,
  CreateTeamDto,
  DecideLeaveDto,
  EmployeeClientAssignmentDto,
  EmployeeDto,
  EmployeesQueryDto,
  LeaveRequestDto,
  LeavesQueryDto,
  PaginatedEnvelope,
  PutEmployeeClientAssignmentsDto,
  PutTeamMembersDto,
  ShiftDto,
  ShiftHandoverDto,
  ShiftHandoverResultDto,
  ShiftsQueryDto,
  SuccessEnvelope,
  TeamDetailDto,
  TeamsQueryDto,
  TenantDirectoryOptionDto,
  UpdateEmployeeDto,
  UpdateEmployeeResultDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';

export const workforceApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getEmployeeTenantOptions: builder.query<SuccessEnvelope<TenantDirectoryOptionDto[]>, void>({
      query: () => '/employees/tenant-options',
      providesTags: ['Employees', 'Clients'],
    }),

    getEmployees: builder.query<
      PaginatedEnvelope<EmployeeDto>,
      Partial<EmployeesQueryDto>
    >({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.search?.trim()) qs.set('search', params.search.trim());
        if (params.employmentStatus) qs.set('employmentStatus', params.employmentStatus);
        if (params.department) qs.set('department', params.department);
        if (params.teamId) qs.set('teamId', params.teamId);
        const q = qs.toString();
        return `/employees${q ? `?${q}` : ''}`;
      },
      providesTags: ['Employees'],
    }),

    createEmployee: builder.mutation<
      SuccessEnvelope<CreateEmployeeResponseDto>,
      CreateEmployeeDto
    >({
      query: (body) => ({
        url: '/employees',
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Employees'],
    }),

    updateEmployee: builder.mutation<
      SuccessEnvelope<UpdateEmployeeResultDto>,
      { employeeId: string; body: UpdateEmployeeDto }
    >({
      query: ({ employeeId, body }) => ({
        url: `/employees/${encodeURIComponent(employeeId)}`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['Employees', 'Teams', 'Tasks'],
    }),

    getEmployeeClientAssignments: builder.query<
      SuccessEnvelope<EmployeeClientAssignmentDto[]>,
      string
    >({
      query: (employeeId) => `/employees/${encodeURIComponent(employeeId)}/client-assignments`,
      providesTags: (_r, _e, employeeId) => [{ type: 'Employees', id: employeeId }],
    }),

    putEmployeeClientAssignments: builder.mutation<
      SuccessEnvelope<EmployeeClientAssignmentDto[]>,
      { employeeId: string; body: PutEmployeeClientAssignmentsDto }
    >({
      query: ({ employeeId, body }) => ({
        url: `/employees/${encodeURIComponent(employeeId)}/client-assignments`,
        method: 'PUT',
        body,
      }),
      invalidatesTags: (_r, _e, { employeeId }) => [
        'Employees',
        'Me',
        { type: 'Employees', id: employeeId },
      ],
    }),

    getTeams: builder.query<PaginatedEnvelope<TeamDetailDto>, Partial<TeamsQueryDto>>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.activeOnly) qs.set('activeOnly', 'true');
        const q = qs.toString();
        return `/teams${q ? `?${q}` : ''}`;
      },
      providesTags: ['Teams'],
    }),

    createTeam: builder.mutation<SuccessEnvelope<TeamDetailDto>, CreateTeamDto>({
      query: (body) => ({
        url: '/teams',
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Teams', 'Employees'],
    }),

    putTeamMembers: builder.mutation<
      SuccessEnvelope<TeamDetailDto>,
      { teamId: string; body: PutTeamMembersDto }
    >({
      query: ({ teamId, body }) => ({
        url: `/teams/${encodeURIComponent(teamId)}/members`,
        method: 'PUT',
        body,
      }),
      invalidatesTags: ['Teams', 'Employees', 'Me'],
    }),

    getShifts: builder.query<PaginatedEnvelope<ShiftDto>, Partial<ShiftsQueryDto>>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.employeeId) qs.set('employeeId', params.employeeId);
        if (params.dateFrom) qs.set('dateFrom', params.dateFrom);
        if (params.dateTo) qs.set('dateTo', params.dateTo);
        if (params.status) qs.set('status', params.status);
        const q = qs.toString();
        return `/shifts${q ? `?${q}` : ''}`;
      },
      providesTags: ['Shifts'],
    }),

    createShift: builder.mutation<SuccessEnvelope<ShiftDto>, CreateShiftDto>({
      query: (body) => ({
        url: '/shifts',
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Shifts'],
    }),

    handoverShift: builder.mutation<
      SuccessEnvelope<ShiftHandoverResultDto>,
      { shiftId: string; body: ShiftHandoverDto }
    >({
      query: ({ shiftId, body }) => ({
        url: `/shifts/${encodeURIComponent(shiftId)}/handover`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Shifts', 'Tasks'],
    }),

    getAttendance: builder.query<PaginatedEnvelope<AttendanceDto>, Partial<AttendanceQueryDto>>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.employeeId) qs.set('employeeId', params.employeeId);
        if (params.dateFrom) qs.set('dateFrom', params.dateFrom);
        if (params.dateTo) qs.set('dateTo', params.dateTo);
        if (params.status) qs.set('status', params.status);
        const q = qs.toString();
        return `/attendance${q ? `?${q}` : ''}`;
      },
      providesTags: ['Attendance'],
    }),

    clockIn: builder.mutation<SuccessEnvelope<AttendanceDto>, ClockInDto>({
      query: (body) => ({
        url: '/attendance/clock-in',
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Attendance'],
    }),

    clockOut: builder.mutation<SuccessEnvelope<AttendanceDto>, ClockOutDto>({
      query: (body) => ({
        url: '/attendance/clock-out',
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Attendance'],
    }),

    correctAttendance: builder.mutation<
      SuccessEnvelope<AttendanceDto>,
      { attendanceId: string; body: CorrectAttendanceDto }
    >({
      query: ({ attendanceId, body }) => ({
        url: `/attendance/${encodeURIComponent(attendanceId)}`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['Attendance'],
    }),

    getLeaves: builder.query<PaginatedEnvelope<LeaveRequestDto>, Partial<LeavesQueryDto>>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.employeeId) qs.set('employeeId', params.employeeId);
        if (params.status) qs.set('status', params.status);
        const q = qs.toString();
        return `/leaves${q ? `?${q}` : ''}`;
      },
      providesTags: ['Leaves'],
    }),

    requestLeave: builder.mutation<SuccessEnvelope<LeaveRequestDto>, CreateLeaveDto>({
      query: (body) => ({
        url: '/leaves',
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Leaves'],
    }),

    decideLeave: builder.mutation<
      SuccessEnvelope<LeaveRequestDto>,
      { leaveId: string; body: DecideLeaveDto }
    >({
      query: ({ leaveId, body }) => ({
        url: `/leaves/${encodeURIComponent(leaveId)}/decide`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Leaves', 'Shifts'],
    }),
  }),
});

export const {
  useGetEmployeeTenantOptionsQuery,
  useGetEmployeesQuery,
  useCreateEmployeeMutation,
  useUpdateEmployeeMutation,
  useGetEmployeeClientAssignmentsQuery,
  usePutEmployeeClientAssignmentsMutation,
  useGetTeamsQuery,
  useCreateTeamMutation,
  usePutTeamMembersMutation,
  useGetShiftsQuery,
  useCreateShiftMutation,
  useHandoverShiftMutation,
  useGetAttendanceQuery,
  useClockInMutation,
  useClockOutMutation,
  useCorrectAttendanceMutation,
  useGetLeavesQuery,
  useRequestLeaveMutation,
  useDecideLeaveMutation,
} = workforceApi;
