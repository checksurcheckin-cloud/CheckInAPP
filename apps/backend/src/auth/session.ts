import { PrismaService } from '../prisma/prisma.service';

export interface UserJwtPayload {
  sub: string; // userId
  companyId: string;
  role: string;
  iat?: number;
}

// Jeton émis avant la dernière révocation des sessions de ce compte
// (changement de mot de passe) : refusé. Même principe que les tablettes
// (DeviceJwtStrategy et qrRotatedAt), à la seconde près comme `iat`.
export function issuedBeforeRevocation(iat: number | undefined, revokedAt: Date | null): boolean {
  if (!revokedAt) return false;
  if (iat == null) return true;
  return iat < Math.floor(revokedAt.getTime() / 1000);
}

// Relit le compte à chaque requête : un compte désactivé, ou dont les
// sessions ont été révoquées, perd l'accès tout de suite — pas 15 minutes
// plus tard à l'expiration du jeton. Le rôle et l'entreprise viennent de la
// base, pas du jeton : un changement de rôle s'applique aussi tout de suite.
// null = session refusée.
export async function loadActiveSession(prisma: PrismaService, payload: UserJwtPayload) {
  if (!payload?.sub) return null;
  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { id: true, companyId: true, role: true, status: true, sessionsRevokedAt: true },
  });
  if (!user || user.status !== 'active') return null;
  if (user.companyId !== payload.companyId) return null;
  if (issuedBeforeRevocation(payload.iat, user.sessionsRevokedAt)) return null;
  return { userId: user.id, companyId: user.companyId, role: user.role as string };
}
