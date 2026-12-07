import { TimeEntryType } from '@prisma/client';
import { IsBoolean, IsEnum, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class CorrectTimeEntryDto {
  // Heure locale du site, le même jour que le pointage d'origine.
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "L'heure doit être au format HH:mm" })
  time!: string;

  // Le lendemain (départ d'un shift de nuit).
  @IsOptional()
  @IsBoolean()
  nextDay?: boolean;

  @IsOptional()
  @IsEnum(TimeEntryType)
  type?: TimeEntryType;

  @IsString()
  @MinLength(3, { message: 'Indiquez le motif de la correction' })
  @MaxLength(500)
  reason!: string;
}

export class CorrectionReasonDto {
  @IsString()
  @MinLength(3, { message: 'Indiquez le motif' })
  @MaxLength(500)
  reason!: string;
}

export class TimeEntryDayQueryDto {
  @Matches(/^[0-9a-f-]{36}$/i)
  userId!: string;

  @Matches(/^[0-9a-f-]{36}$/i)
  siteId!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;
}
