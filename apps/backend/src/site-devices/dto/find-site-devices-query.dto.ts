import { IsOptional, IsUUID } from 'class-validator';

export class FindSiteDevicesQueryDto {
  @IsOptional()
  @IsUUID()
  siteId?: string;
}
