import { IsString, IsUUID, Matches } from 'class-validator';

// L'employé choisit son nom dans l'annuaire du kiosk puis tape son PIN, comme
// au pointage : identifié par verifyPin (blocage après 5 échecs), jamais par
// le PIN seul — 10 000 PIN possibles, un essai au hasard tombait sur
// quelqu'un une fois sur 100 dans une équipe de 100.
export class EnrollBadgeDto {
  @IsUUID()
  userId: string;

  @Matches(/^\d{4}$/, { message: 'Le PIN doit contenir exactement 4 chiffres' })
  pin: string;

  @IsString()
  badgeCode: string;
}
