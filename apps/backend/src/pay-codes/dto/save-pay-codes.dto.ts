import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { PAY_CODE_EXPORT_UNITS, PAY_CODE_STATUSES, PayCodeExportUnit, PayCodeStatus } from '../pay-code-catalog';

export class PayCodeMappingDto {
  @IsString()
  @MaxLength(40)
  code: string;

  // Catégorie de travailleur visée ('all' par défaut).
  @IsOptional()
  @IsIn(PAY_CODE_STATUSES)
  status?: PayCodeStatus;

  // Défaut : heures décimales, ou jours pour un code en jours.
  @IsOptional()
  @IsIn(PAY_CODE_EXPORT_UNITS)
  exportUnit?: PayCodeExportUnit;

  // Vide = pas de correspondance (le code n'est pas exporté).
  @IsString()
  @MaxLength(40)
  externalCode: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  externalLabel?: string | null;
}

// Remplace toutes les correspondances de l'entreprise.
export class SavePayCodesDto {
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PayCodeMappingDto)
  mappings: PayCodeMappingDto[];

  // Des propositions de l'IA sont enregistrées : l'admin a confirmé les
  // avoir vérifiées une à une (tracé dans l'AuditLog).
  @IsOptional()
  @IsBoolean()
  aiVerified?: boolean;
}
