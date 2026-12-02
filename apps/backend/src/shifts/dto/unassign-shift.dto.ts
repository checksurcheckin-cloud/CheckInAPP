import { IsBoolean } from 'class-validator';

export class UnassignShiftDto {
  // Shift publié : true = il retourne sur le Shift market (créneau libre,
  // même public qu'avant) ; false = il repasse en brouillon, hors marché.
  // Sans effet sur un brouillon.
  @IsBoolean()
  keepOnMarket: boolean;
}
