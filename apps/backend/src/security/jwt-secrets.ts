// Les jetons d'accès, de rafraîchissement et des tablettes sont signés avec
// trois secrets distincts. S'il en manque un, @nestjs/jwt signe avec le
// secret par défaut du module (celui des jetons d'accès) ; s'ils sont égaux,
// un jeton se fait passer pour un autre — un refresh token de 30 jours
// servirait de jeton d'accès. Dans les deux cas, on refuse de démarrer.
// (La console plateforme vérifie le sien à chaque requête, platformSecret.)
export const JWT_SECRET_VARS = ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'JWT_DEVICE_SECRET'] as const;

export function jwtSecretProblems(env: Record<string, string | undefined> = process.env): string[] {
  const problems: string[] = [];
  for (const name of JWT_SECRET_VARS) {
    if (!env[name]?.trim()) problems.push(`${name} manquant`);
  }
  for (let i = 0; i < JWT_SECRET_VARS.length; i++) {
    for (let j = i + 1; j < JWT_SECRET_VARS.length; j++) {
      const a = JWT_SECRET_VARS[i];
      const b = JWT_SECRET_VARS[j];
      if (env[a]?.trim() && env[a] === env[b]) problems.push(`${a} et ${b} identiques`);
    }
  }
  return problems;
}

export function assertJwtSecrets(env: Record<string, string | undefined> = process.env): void {
  const problems = jwtSecretProblems(env);
  if (problems.length > 0) {
    throw new Error(`Secrets JWT mal configurés : ${problems.join(', ')}. Chacun doit être posé et différent des autres.`);
  }
}
