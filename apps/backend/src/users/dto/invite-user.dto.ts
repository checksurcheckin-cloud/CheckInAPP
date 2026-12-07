import { UserRole } from '@prisma/client';
import {
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class InviteUserDto {
  @IsEmail()
  email: string;

  @IsString()
  firstName: string;

  @IsString()
  lastName: string;

  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  // Site de rattachement, optionnel — voir CLAUDE.md décision #25.
  @IsOptional()
  @IsUUID()
  siteId?: string;

  // Contrat, facultatif, saisi dans la même fenêtre que l'invitation —
  // mêmes champs et mêmes règles que UpdateUserContractDto (conformité,
  // décision #39 ; paie, décision #43).
  @IsOptional()
  @IsIn(['full_time', 'part_time', 'student', 'flexi_job'])
  contractType?: 'full_time' | 'part_time' | 'student' | 'flexi_job';

  // Gardé seulement pour un temps partiel.
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(50)
  weeklyContractHours?: number;

  // "YYYY-MM-DD"
  @IsOptional()
  @IsDateString({ strict: true })
  birthDate?: string;

  @IsOptional()
  @IsIn(['blue_collar', 'white_collar'])
  payrollStatus?: 'blue_collar' | 'white_collar';

  @IsOptional()
  @IsString()
  @MaxLength(40)
  externalPayrollId?: string;
}
