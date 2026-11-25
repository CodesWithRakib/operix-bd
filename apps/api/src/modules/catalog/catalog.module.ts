import { Module } from '@nestjs/common';
import { CatalogImportService } from './catalog-import.service.js';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';

@Module({
  controllers: [CatalogController],
  providers: [CatalogService, CatalogImportService],
  exports: [CatalogService, CatalogImportService],
})
export class CatalogModule {}
