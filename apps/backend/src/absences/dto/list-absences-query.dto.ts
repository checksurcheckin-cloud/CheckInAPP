import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class ListAbsencesQueryDto {
  // Absences qui touchent la période [from, to] (dates locales incluses).
  @IsOptional()
  @Matches(DATE)
  from?: string;

  @IsOptional()
  @Matches(DATE)
  to?: string;

  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsIn(['requested', 'approved', 'rejected', 'cancelled'])
  status?: 'requested' | 'approved' | 'rejected' | 'cancelled';
}
