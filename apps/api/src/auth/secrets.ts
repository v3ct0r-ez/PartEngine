/**
 * JWT signing secret. Fails closed: there is deliberately NO fallback value —
 * a hardcoded default would let anyone who reads the source forge an admin
 * token. The desktop build generates a random secret per install; server
 * deployments must set JWT_ACCESS_SECRET (e.g. `openssl rand -hex 32`).
 */
export function jwtAccessSecret(): string {
  const s = process.env.JWT_ACCESS_SECRET?.trim();
  if (!s || s.length < 16 || s.startsWith('change-me')) {
    throw new Error(
      'JWT_ACCESS_SECRET is missing, too short (<16 chars) or a placeholder. ' +
        'Set a strong random value, e.g. `openssl rand -hex 32`.',
    );
  }
  return s;
}
