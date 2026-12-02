import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { AbsenceType } from '@prisma/client';

export const ABSENCE_TYPES: AbsenceType[] = [
  'sick',
  'work_accident',
  'annual_leave',
  'family_leave',
  'unpaid_leave',
  'training',
  'other',
];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class CreateAbsenceDto {
  // Manager : l'employé concerné. Employé : omis (lui-même).
  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsIn(ABSENCE_TYPES)
  type: AbsenceType;

  // Journées entières, dates locales incluses.
  @Matches(DATE)
  startDate: string;

  @Matches(DATE)
  endDate: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
