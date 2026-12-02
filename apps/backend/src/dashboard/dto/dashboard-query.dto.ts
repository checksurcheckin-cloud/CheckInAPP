import { IsOptional, IsUUID } from 'class-validator';

export class DashboardQueryDto {
  // Absent = tous les magasins du périmètre de l'utilisateur.
  @IsOptional()
  @IsUUID()
  siteId?: string;
}
