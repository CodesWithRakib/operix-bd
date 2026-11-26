import { Module } from '@nestjs/common';
import { KnowledgeModule } from '../knowledge/knowledge.module.js';
import { AiAssistanceController } from './ai-assistance.controller.js';
import { AiAssistanceService } from './ai-assistance.service.js';
import { PiiRedactorService } from './pii-redactor.service.js';
import { WorkflowRunnerService } from './workflow-runner.service.js';
import { WorkflowsController } from './workflows.controller.js';
import { WorkflowsService } from './workflows.service.js';

@Module({
  imports: [KnowledgeModule],
  controllers: [WorkflowsController, AiAssistanceController],
  providers: [PiiRedactorService, WorkflowsService, WorkflowRunnerService, AiAssistanceService],
  exports: [PiiRedactorService, WorkflowsService, WorkflowRunnerService, AiAssistanceService],
})
export class AutomationModule {}
