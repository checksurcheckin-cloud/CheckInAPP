import { IsDateString } from 'class-validator';

export class FindCoworkersQueryDto {
  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;
}
