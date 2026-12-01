import { SignJWT, jwtVerify, type JWTPayload } from 'jose';

// Kept apart from lib/auth so it has no Next imports and can be tested with plain node.
const secret = () => {
  if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET environment variable is not set');
  return new TextEncoder().encode(process.env.AUTH_SECRET);
};

/**
 * After a correct authenticator code, this browser is not asked for one again for seven days: the
 * password alone signs in. The seven days run from the code, and are not extended by signing in, so
 * the code is asked again every seven days. Tied to the session version, so a password reset, an
 * admin edit, or turning two-step sign-in off or on ends it. The claim is named `trust`, not
 * `username`, so this token can never pass as a session or a pending sign-in.
 */
export const TRUST_DAYS = 7;

export async function createTrustToken(u: { username: string; sv: number }): Promise<string> {
  return new SignJWT({ trust: u.username, sv: u.sv } as JWTPayload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${TRUST_DAYS}d`)
    .sign(secret());
}

export async function trustTokenFits(token: string | undefined, u: { username: string; sv: number }): Promise<boolean> {
  const p = token ? await jwtVerify(token, secret()).then((r) => r.payload, () => null) : null;
  return !!p && p.trust === u.username && p.sv === u.sv;
}
