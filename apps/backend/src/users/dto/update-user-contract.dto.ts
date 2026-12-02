import { IsDateString, IsIn, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

// Données de contrat utilisées par les contrôles de conformité du planning
// (src/compliance). `null` efface la valeur ; un champ absent n'est pas touché.
export class UpdateUserContractDto {
  @IsOptional()
  @IsIn(['full_time', 'part_time', 'student', 'flexi_job'])
  contractType?: 'full_time' | 'part_time' | 'student' | 'flexi_job' | null;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(50)
  weeklyContractHours?: number | null;

  // "YYYY-MM-DD"
  @IsOptional()
  @IsDateString({ strict: true })
  birthDate?: string | null;

  // Codes de paie (décision #43) : ouvrier / employé, et matricule chez le
  // secrétariat social.
  @IsOptional()
  @IsIn(['blue_collar', 'white_collar'])
  payrollStatus?: 'blue_collar' | 'white_collar' | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  externalPayrollId?: string | null;
}
