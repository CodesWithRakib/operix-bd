import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { CrmController } from './crm.controller.js';
import { LeadConversionService } from './lead-conversion.service.js';
import { LeadsService } from './leads.service.js';
import { ProposalsService } from './proposals.service.js';

@Module({
  imports: [ClientsModule],
  controllers: [CrmController],
  providers: [LeadsService, LeadConversionService, ProposalsService],
  exports: [LeadsService, LeadConversionService, ProposalsService],
})
export class CrmModule {}
