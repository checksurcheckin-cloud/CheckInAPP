import {
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { SubscriptionStatus } from '@prisma/client';

export const SUBSCRIPTION_PLANS = ['trial', 'starter', 'pro', 'enterprise'] as const;

export class PlatformLoginDto {
  @IsEmail()
  email: string;

  @IsString()
  @MaxLength(200)
  password: string;
}

// Champs absents = inchangés ; `null` explicite = vidé (seats, dates, notes).
export class UpdateSubscriptionDto {
  @IsOptional()
  @IsIn(SUBSCRIPTION_PLANS)
  plan?: string;

  @IsOptional()
  @IsEnum(SubscriptionStatus)
  status?: SubscriptionStatus;

  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsInt()
  @Min(0)
  seats?: number | null;

  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsDateString()
  trialEndsAt?: string | null;

  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsDateString()
  currentPeriodEnd?: string | null;

  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}

// Nouvelle entreprise créée depuis la console (en attendant l'inscription en
// ligne) : l'entreprise, son abonnement et son premier admin, invité.
export class CreateCompanyDto {
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  companyName: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  adminFirstName: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  adminLastName: string;

  @IsEmail()
  adminEmail: string;

  @IsOptional()
  @IsIn(SUBSCRIPTION_PLANS)
  plan?: string;

  @IsOptional()
  @IsEnum(SubscriptionStatus)
  status?: SubscriptionStatus;

  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsInt()
  @Min(0)
  seats?: number | null;

  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsDateString()
  trialEndsAt?: string | null;

  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}
