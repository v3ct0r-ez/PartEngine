import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreateStockCountDto {
  @IsString() warehouseId: string;
  /** Count only this main location and its slots; omit for the whole warehouse. */
  @IsOptional() @IsString() rootLocationId?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class CountLineUpdateDto {
  @IsString() lineId: string;
  /** Counted quantity; null clears the count (line back to "not counted"). */
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) counted?: number | null;
}

export class UpdateCountLinesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => CountLineUpdateDto)
  lines: CountLineUpdateDto[];
}

/** A component found where the snapshot had nothing (expected = current stock, usually 0). */
export class AddCountLineDto {
  @IsString() componentId: string;
  @IsString() locationId: string;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) counted: number;
}
