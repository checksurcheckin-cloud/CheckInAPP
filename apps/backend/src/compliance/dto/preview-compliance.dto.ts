import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID } from 'class-validator';

// « Et si ce shift était donné à ces employés ? » — candidats d'un échange ou
// d'un créneau libre du Shift market, avant validation par le manager.
export class PreviewComplianceDto {
  @IsUUID()
  shiftId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  userIds: string[];
}
