import { z } from 'zod';
import { OffsetPaginationQuerySchema } from './envelopes.js';
import { PriorityLevelSchema, TaskStatusSchema, TaskTypeSchema } from './enums.js';

export const TasksQuerySchema = OffsetPaginationQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  status: TaskStatusSchema.optional(),
  priority: PriorityLevelSchema.optional(),
  taskType: TaskTypeSchema.optional(),
  assignedUserId: z.string().uuid().optional(),
  overdueOnly: z.coerce.boolean().optional(),
  mineOnly: z.coerce.boolean().optional(),
});
export type TasksQueryDto = z.infer<typeof TasksQuerySchema>;

export const CreateTaskSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(4000).nullable().optional(),
  taskType: TaskTypeSchema.default('GENERAL'),
  priority: PriorityLevelSchema.default('NORMAL'),
  assignedUserId: z.string().uuid().nullable().optional(),
  relatedEntityType: z.string().trim().max(60).nullable().optional(),
  relatedEntityId: z.string().uuid().nullable().optional(),
  dueAt: z.string().datetime().nullable().optional(),
  internalOnly: z.boolean().optional(),
});
export type CreateTaskDto = z.infer<typeof CreateTaskSchema>;

export const AssignTaskSchema = z.object({
  assignedUserId: z.string().uuid(),
});
export type AssignTaskDto = z.infer<typeof AssignTaskSchema>;

export const CompleteTaskSchema = z.object({
  status: z.enum(['IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'CANCELLED']).default('COMPLETED'),
  completionNote: z.string().trim().max(2000).optional(),
});
export type CompleteTaskDto = z.infer<typeof CompleteTaskSchema>;

export const CreateTaskCommentSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});
export type CreateTaskCommentDto = z.infer<typeof CreateTaskCommentSchema>;

export const TaskCommentDtoSchema = z.object({
  id: z.string().uuid(),
  taskId: z.string().uuid(),
  authorUserId: z.string().uuid(),
  authorName: z.string(),
  body: z.string(),
  createdAt: z.string(),
});
export type TaskCommentDto = z.infer<typeof TaskCommentDtoSchema>;

export const TaskDtoSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid().nullable(),
  title: z.string(),
  description: z.string().nullable(),
  taskType: TaskTypeSchema,
  priority: PriorityLevelSchema,
  status: TaskStatusSchema,
  assignedUserId: z.string().uuid().nullable(),
  assignedUserName: z.string().nullable(),
  createdBy: z.string().uuid(),
  createdByName: z.string(),
  relatedEntityType: z.string().nullable(),
  relatedEntityId: z.string().uuid().nullable(),
  dueAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  commentsCount: z.number().int().min(0).default(0),
});
export type TaskDto = z.infer<typeof TaskDtoSchema>;

export const TaskDetailDtoSchema = TaskDtoSchema.extend({
  comments: z.array(TaskCommentDtoSchema),
});
export type TaskDetailDto = z.infer<typeof TaskDetailDtoSchema>;
