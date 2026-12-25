import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Roles } from '../auth/roles.decorator';
import { AttachmentsService, safeContentType, type UploadedFile as PeFile } from './attachments.service';

@ApiTags('attachments')
@ApiBearerAuth()
@Controller()
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Get('components/:id/attachments')
  list(@Param('id') id: string) {
    return this.attachments.list(id);
  }

  @Roles('WAREHOUSE_MANAGER', 'TECHNICIAN')
  @Post('components/:id/attachments')
  // Browsers send file names as UTF-8; multer's default (latin1) garbles accents.
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 50 * 1024 * 1024 }, defParamCharset: 'utf8' } as MulterOptions))
  upload(@Param('id') id: string, @UploadedFile() file?: PeFile) {
    if (!file) throw new BadRequestException('No file uploaded');
    return this.attachments.upload(id, file);
  }

  @Get('attachments/:id/download')
  async download(@Param('id') id: string, @Res() res: Response) {
    const { att, buffer } = await this.attachments.getForDownload(id);
    // Re-sanitise (also covers rows stored before type whitelisting) and never
    // let the browser sniff or execute the content: only PDFs/raster images are
    // shown inline, everything else is a download; a sandbox CSP blocks scripts.
    const type = safeContentType(att.contentType);
    const inline = type === 'application/pdf' || type.startsWith('image/');
    res.setHeader('Content-Type', type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(att.fileName)}`,
    );
    res.send(buffer);
  }

  @Roles('WAREHOUSE_MANAGER', 'TECHNICIAN')
  @Delete('attachments/:id')
  remove(@Param('id') id: string) {
    return this.attachments.remove(id);
  }
}
