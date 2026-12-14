import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { LocationsService } from './locations.service';
import { StockCountsController } from './stock-counts.controller';
import { StockCountsService } from './stock-counts.service';

@Module({
  imports: [AuthModule],
  // StockCountsController first: its static 'inventory/counts' routes must not
  // be shadowed by any parameterised inventory route.
  controllers: [StockCountsController, InventoryController],
  providers: [InventoryService, LocationsService, StockCountsService],
  exports: [InventoryService],
})
export class InventoryModule {}
