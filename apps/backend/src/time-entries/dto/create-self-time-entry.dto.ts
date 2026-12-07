import { TimeEntryType } from '@prisma/client';
import { IsEnum, IsIn, IsLatitude, IsLongitude, IsUUID, ValidateIf } from 'class-validator';

// Émis par checkin-mobile — l'employé pointe pour lui-même, authentifié par
// son propre JWT utilisateur. Seulement 'gps' (auto-pointage géolocalisé).
// L'ancien 'qr_scan_own_phone' + deviceId (le téléphone scannait le QR fixe
// du terminal) est supprimé : il n'exigeait qu'un deviceId, que l'employé
// retrouve dans ses propres pointages — il pouvait pointer de chez lui,
// enregistré comme un scan sur place. Le QR passe par la tablette
// (POST /time-entries/scan-rotating-qr).
export class CreateSelfTimeEntryDto {
  @IsEnum(TimeEntryType)
  type: TimeEntryType;

  @IsIn(['gps'])
  source: 'gps';

  // Optionnel : sans siteId, le backend déduit le site (dernier pointage,
  // shift en cours, site de rattachement, puis site le plus proche — voir
  // TimeEntriesService.resolveGpsSite) — l'app mobile
  // ne demande plus de choisir un site. Encore accepté pour les anciennes
  // versions de l'app.
  @ValidateIf((o) => o.siteId !== undefined)
  @IsUUID()
  siteId?: string;

  @IsLatitude()
  geoLat: number;

  @IsLongitude()
  geoLng: number;
}
