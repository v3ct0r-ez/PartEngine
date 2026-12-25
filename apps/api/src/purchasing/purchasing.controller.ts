import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/roles.decorator';
import { WarehouseAccessService, type Actor } from '../auth/warehouse-access.service';
import { PurchaseOrdersService } from './purchase-orders.service';
import {
  CreatePurchaseOrderDto,
  CreateReorderDraftsDto,
  CreateSupplierDto,
  ReceiveOrderDto,
  SetPreferredSupplierPartDto,
  SubmitOrderDto,
  UpdateSupplierDto,
  UpsertSupplierPartDto,
} from './purchasing.dto';
import { ReorderService } from './reorder.service';
import { SuppliersService } from './suppliers.service';

@ApiTags('purchasing')
@ApiBearerAuth()
@Controller()
export class PurchasingController {
  constructor(
    private readonly suppliers: SuppliersService,
    private readonly orders: PurchaseOrdersService,
    private readonly access: WarehouseAccessService,
    private readonly reorder: ReorderService,
  ) {}

  // ── Reorder below minimum ("riordino sotto scorta") ──────
  @Roles('PURCHASING', 'WAREHOUSE_MANAGER')
  @Get('reorder/suggestions')
  reorderSuggestions() {
    return this.reorder.suggestions();
  }

  @Roles('PURCHASING', 'WAREHOUSE_MANAGER')
  @Post('reorder/drafts')
  reorderDrafts(@Body() dto: CreateReorderDraftsDto) {
    return this.reorder.createDrafts(dto);
  }

  // ── Suppliers ────────────────────────────────────────────
  @Get('suppliers')
  listSuppliers() {
    return this.suppliers.findAll();
  }

  @Get('suppliers/:id')
  getSupplier(@Param('id') id: string) {
    return this.suppliers.findOne(id);
  }

  @Roles('PURCHASING', 'WAREHOUSE_MANAGER')
  @Post('suppliers')
  createSupplier(@Body() dto: CreateSupplierDto) {
    return this.suppliers.create(dto);
  }

  @Roles('PURCHASING', 'WAREHOUSE_MANAGER')
  @Patch('suppliers/:id')
  updateSupplier(@Param('id') id: string, @Body() dto: UpdateSupplierDto) {
    return this.suppliers.update(id, dto);
  }

  @Roles('WAREHOUSE_MANAGER')
  @Delete('suppliers/:id')
  deleteSupplier(@Param('id') id: string) {
    return this.suppliers.remove(id);
  }

  @Roles('PURCHASING', 'WAREHOUSE_MANAGER')
  @Post('supplier-parts')
  upsertPart(@Body() dto: UpsertSupplierPartDto) {
    return this.suppliers.upsertPart(dto);
  }

  @Roles('PURCHASING', 'WAREHOUSE_MANAGER')
  @Patch('supplier-parts/:id/preferred')
  setPreferredPart(@Param('id') id: string, @Body() dto: SetPreferredSupplierPartDto) {
    return this.suppliers.setPreferredPart(id, dto.isPreferred);
  }

  @Get('components/:id/supplier-parts')
  partsForComponent(@Param('id') id: string) {
    return this.suppliers.partsForComponent(id);
  }

  // ── Purchase orders ──────────────────────────────────────
  @Get('purchase-orders')
  listOrders() {
    return this.orders.findAll();
  }

  @Get('purchase-orders/:id')
  getOrder(@Param('id') id: string) {
    return this.orders.findOne(id);
  }

  @Roles('PURCHASING', 'WAREHOUSE_MANAGER')
  @Post('purchase-orders')
  createOrder(@Body() dto: CreatePurchaseOrderDto) {
    return this.orders.create(dto);
  }

  @Roles('PURCHASING', 'WAREHOUSE_MANAGER')
  @Post('purchase-orders/:id/submit')
  submitOrder(@Param('id') id: string, @Body() dto: SubmitOrderDto) {
    return this.orders.submit(id, dto);
  }

  @Roles('PURCHASING', 'WAREHOUSE_MANAGER')
  @Post('purchase-orders/:id/cancel')
  cancelOrder(@Param('id') id: string) {
    return this.orders.cancel(id);
  }

  @Roles('PURCHASING', 'WAREHOUSE_MANAGER', 'TECHNICIAN')
  @Post('purchase-orders/:id/receive')
  async receiveOrder(
    @Param('id') id: string,
    @Body() dto: ReceiveOrderDto,
    @Req() req: { user?: Actor },
  ) {
    // Goods land in dto.locationId — require write access to its warehouse.
    await this.access.assertCanWrite(req.user, await this.access.warehouseOfLocation(dto.locationId));
    return this.orders.receive(id, dto, req.user?.id);
  }
}
