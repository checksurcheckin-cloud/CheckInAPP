import { IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { AbsenceType } from '@prisma/client';
import { ABSENCE_TYPES } from './create-absence.dto';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// Manager : corriger une absence (dates, type, note) ou cocher le certificat.
export class UpdateAbsenceDto {
  @IsOptional()
  @IsIn(ABSENCE_TYPES)
  type?: AbsenceType;

  @IsOptional()
  @Matches(DATE)
  startDate?: string;

  @IsOptional()
  @Matches(DATE)
  endDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsOptional()
  @IsBoolean()
  certificateReceived?: boolean;
}
