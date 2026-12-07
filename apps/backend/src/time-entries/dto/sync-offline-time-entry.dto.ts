import { IsIn, IsISO8601, IsString, IsUUID, Matches, ValidateIf } from 'class-validator';

// Pointage fait sur la tablette pendant une coupure réseau, envoyé à son
// retour (décision #53). Les deux heures viennent de l'horloge de la
// tablette : le serveur n'utilise que leur ÉCART (temps écoulé depuis le
// scan), jamais l'heure absolue, et reconstitue l'heure du pointage sur sa
// propre horloge — une tablette à l'heure fausse ne fausse donc pas le
// pointage.
export class SyncOfflineTimeEntryDto {
  @IsUUID()
  clientEntryId: string;

  // Heure du scan, horloge de la tablette.
  @IsISO8601()
  capturedAt: string;

  // Heure de l'envoi, même horloge.
  @IsISO8601()
  sentAt: string;

  @IsIn(['qr', 'pin'])
  method: 'qr' | 'pin';

  // QR rotatif lu par la caméra ({ userId, code }), vérifié à l'heure du scan.
  @ValidateIf((o) => o.method === 'qr')
  @IsString()
  payload?: string;

  @ValidateIf((o) => o.method === 'pin')
  @IsUUID()
  userId?: string;

  @ValidateIf((o) => o.method === 'pin')
  @Matches(/^\d{4}$/, { message: 'Le PIN doit contenir exactement 4 chiffres' })
  pin?: string;
}
