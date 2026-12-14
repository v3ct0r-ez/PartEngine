import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/roles.decorator';
import { WarehouseAccessService, type Actor } from '../auth/warehouse-access.service';
import { AddCountLineDto, CreateStockCountDto, UpdateCountLinesDto } from './stock-counts.dto';
import { StockCountsService } from './stock-counts.service';

/**
 * Physical inventory sessions. Counting is open to warehouse staff with write
 * access to the warehouse; applying (which rewrites stock) and cancelling are
 * reserved to warehouse managers.
 */
@ApiTags('inventory')
@ApiBearerAuth()
@Controller('inventory/counts')
export class StockCountsController {
  constructor(
    private readonly counts: StockCountsService,
    private readonly access: WarehouseAccessService,
  ) {}

  @Get()
  list(@Query('status') status?: string, @Query('warehouseId') warehouseId?: string) {
    return this.counts.findAll({ status, warehouseId });
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.counts.findOne(id);
  }

  @Roles('WAREHOUSE_MANAGER', 'TECHNICIAN')
  @Post()
  async create(@Body() dto: CreateStockCountDto, @Req() req: { user?: Actor }) {
    await this.access.assertCanWrite(req.user, dto.warehouseId);
    return this.counts.create(dto, req.user?.id);
  }

  @Roles('WAREHOUSE_MANAGER', 'TECHNICIAN')
  @Patch(':id/lines')
  async setCounts(@Param('id') id: string, @Body() dto: UpdateCountLinesDto, @Req() req: { user?: Actor }) {
    await this.access.assertCanWrite(req.user, await this.counts.warehouseOf(id));
    return this.counts.setCounts(id, dto);
  }

  @Roles('WAREHOUSE_MANAGER', 'TECHNICIAN')
  @Post(':id/lines')
  async addLine(@Param('id') id: string, @Body() dto: AddCountLineDto, @Req() req: { user?: Actor }) {
    await this.access.assertCanWrite(req.user, await this.counts.warehouseOf(id));
    return this.counts.addLine(id, dto);
  }

  @Roles('WAREHOUSE_MANAGER')
  @Post(':id/apply')
  async apply(@Param('id') id: string, @Req() req: { user?: Actor }) {
    await this.access.assertCanWrite(req.user, await this.counts.warehouseOf(id));
    return this.counts.apply(id, req.user?.id);
  }

  @Roles('WAREHOUSE_MANAGER')
  @Post(':id/cancel')
  async cancel(@Param('id') id: string, @Req() req: { user?: Actor }) {
    await this.access.assertCanWrite(req.user, await this.counts.warehouseOf(id));
    return this.counts.cancel(id);
  }
}
