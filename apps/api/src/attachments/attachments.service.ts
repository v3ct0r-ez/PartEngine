import { Injectable, NotFoundException } from '@nestjs/common';
import { AttachmentKind } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from './storage.service';

/** Content types we store/serve as-is; anything else becomes a generic binary
 *  (prevents serving attacker-supplied text/html or SVG with script). */
const SAFE_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'text/plain',
  'text/csv',
  'application/zip',
]);
export function safeContentType(mimetype: string): string {
  const t = (mimetype || '').toLowerCase().split(';')[0].trim();
  return SAFE_TYPES.has(t) ? t : 'application/octet-stream';
}

export interface UploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

@Injectable()
export class AttachmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
  ) {}

  private kindFor(mimetype: string): AttachmentKind {
    if (mimetype === 'application/pdf') return 'DATASHEET';
    if (mimetype.startsWith('image/')) return 'IMAGE';
    return 'OTHER';
  }

  async upload(componentId: string, file: UploadedFile) {
    const component = await this.prisma.component.findUnique({ where: { id: componentId } });
    if (!component) throw new NotFoundException('Component not found');

    // The storage key never contains client input (the original filename is
    // attacker-controlled and could carry "../" segments); it lives in the DB only.
    const storageKey = `${componentId}/${randomUUID()}`;
    await this.storage.save(storageKey, file.buffer);

    const contentType = safeContentType(file.mimetype);
    const att = await this.prisma.attachment.create({
      data: {
        componentId,
        kind: this.kindFor(contentType),
        fileName: path.basename(file.originalname).slice(0, 255) || 'file',
        contentType,
        sizeBytes: file.size,
        storageKey,
      },
    });
    // A datasheet may resolve the MISSING_DATASHEET alert.
    await this.notifications.evaluateComponent(componentId).catch(() => undefined);
    return att;
  }

  list(componentId: string) {
    return this.prisma.attachment.findMany({
      where: { componentId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, kind: true, fileName: true, contentType: true, sizeBytes: true, createdAt: true },
    });
  }

  async getForDownload(id: string) {
    const att = await this.prisma.attachment.findUnique({ where: { id } });
    if (!att) throw new NotFoundException('Attachment not found');
    const buffer = await this.storage.read(att.storageKey);
    return { att, buffer };
  }

  async remove(id: string) {
    const att = await this.prisma.attachment.findUnique({ where: { id } });
    if (!att) throw new NotFoundException('Attachment not found');
    await this.storage.remove(att.storageKey);
    await this.prisma.attachment.delete({ where: { id } });
    await this.notifications.evaluateComponent(att.componentId).catch(() => undefined);
    return { id, deleted: true };
  }
}
