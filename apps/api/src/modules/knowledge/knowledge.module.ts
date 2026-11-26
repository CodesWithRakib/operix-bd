import { Module } from '@nestjs/common';
import { AcknowledgmentsService } from './acknowledgments.service.js';
import { KnowledgeSearchService } from './knowledge-search.service.js';
import { KnowledgeController } from './knowledge.controller.js';
import { KnowledgeService } from './knowledge.service.js';

@Module({
  controllers: [KnowledgeController],
  providers: [KnowledgeSearchService, AcknowledgmentsService, KnowledgeService],
  exports: [KnowledgeSearchService, AcknowledgmentsService, KnowledgeService],
})
export class KnowledgeModule {}
