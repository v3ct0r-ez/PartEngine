import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { NotificationKind } from '@partengine/core';
import { Roles } from '../auth/roles.decorator';
import { NotificationsService } from './notifications.service';

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(
    @Query('unread') unread?: string,
    @Query('kind') kind?: NotificationKind,
    @Query('resolved') resolved?: string,
  ) {
    return this.notifications.list({ unreadOnly: unread === 'true', kind, includeResolved: resolved === 'true' });
  }

  @Roles('SUPER_ADMIN', 'WAREHOUSE_MANAGER')
  @Post('evaluate')
  evaluate() {
    return this.notifications.evaluateAll();
  }

  // Notifications are org-wide, so acknowledging one hides it for everyone:
  // only roles that act on stock/orders may do it (not viewers/technicians).
  @Roles('SUPER_ADMIN', 'WAREHOUSE_MANAGER', 'PURCHASING')
  @Post(':id/read')
  markRead(@Param('id') id: string) {
    return this.notifications.markRead(id);
  }

  @Roles('SUPER_ADMIN', 'WAREHOUSE_MANAGER', 'PURCHASING')
  @Post('read-all')
  markAllRead() {
    return this.notifications.markAllRead();
  }
}
