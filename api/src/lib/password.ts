import bcrypt from "bcryptjs";

export const MIN_PASSWORD_LENGTH = 10;
export const BCRYPT_COST = 12;

// Precomputed valid bcrypt cost-12 hash used for constant-time login failure
const DUMMY_PASSWORD_HASH =
  "$2b$12$C6UzMDM.H6dfI/f/IKxGhu6S3j/7B6a7q4/4uQ8q5wK6l8L2xN1rO";

export async function hashPassword(plainPassword: string): Promise<string> {
  return bcrypt.hash(plainPassword, BCRYPT_COST);
}

export async function verifyPassword(
  plainPassword: string,
  passwordHash: string,
): Promise<boolean> {
  return bcrypt.compare(plainPassword, passwordHash);
}

export async function verifyDummyPassword(plainPassword: string): Promise<void> {
  await bcrypt.compare(plainPassword, DUMMY_PASSWORD_HASH);
}
