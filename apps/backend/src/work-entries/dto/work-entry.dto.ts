import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class WorkEntryRangeDto {
  @Matches(DATE)
  from: string;

  @Matches(DATE)
  to: string;

  // Absent = tous les magasins du périmètre.
  @IsOptional()
  @IsUUID()
  siteId?: string;
}

export class ListWorkEntriesDto extends WorkEntryRangeDto {
  @IsOptional()
  @IsUUID()
  userId?: string;
}

// Toute correction manuelle porte un motif (spec : qui, quand, pourquoi).
export class CreateWorkEntryDto {
  @IsUUID()
  userId: string;

  @IsOptional()
  @IsUUID()
  siteId?: string;

  @Matches(DATE)
  date: string;

  @IsString()
  @MaxLength(40)
  code: string;

  @IsNumber()
  @Min(0.01)
  @Max(24)
  quantity: number;

  @IsIn(['hours', 'days'])
  unit: 'hours' | 'days';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  comment: string;
}

export class UpdateWorkEntryDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  code?: string;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(24)
  quantity?: number;

  @IsOptional()
  @IsIn(['hours', 'days'])
  unit?: 'hours' | 'days';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  comment: string;
}

export class CommentDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  comment: string;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

// Régularisation d'une anomalie de pointage : départ oublié (clock_out),
// shift sans pointage alors qu'il a travaillé (worked : arrivée + départ),
// ou absence injustifiée (unjustified : heures prévues).
export class RegularizeDto {
  @IsUUID()
  userId: string;

  @IsUUID()
  siteId: string;

  @Matches(DATE)
  date: string;

  @IsIn(['clock_out', 'worked', 'unjustified'])
  action: 'clock_out' | 'worked' | 'unjustified';

  @ValidateIf((o) => o.action === 'worked')
  @Matches(HHMM)
  clockIn?: string;

  @ValidateIf((o) => o.action !== 'unjustified')
  @Matches(HHMM)
  clockOut?: string;

  @ValidateIf((o) => o.action === 'unjustified')
  @IsNumber()
  @Min(0.01)
  @Max(24)
  hours?: number;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  comment: string;
}

export class AcknowledgeAnomalyDto {
  @IsString()
  @MaxLength(120)
  key: string;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  comment: string;

  // Magasin de l'anomalie : la clôture est par magasin.
  @IsOptional()
  @IsUUID()
  siteId?: string;
}

export class ValidateWorkEntriesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2000)
  @IsUUID('all', { each: true })
  ids: string[];
}
