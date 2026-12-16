import argon2 from "argon2";
import bcrypt from "bcrypt";

/**
 * True when `plain` is the password behind `stored`. Accounts hold either kind
 * of hash: invited admins and the seeded superadmin bcrypt, all others (and
 * every changed password) argon2. Anything else, like "!disabled", never matches.
 */
export const verifyPassword = async (stored: string, plain: unknown): Promise<boolean> => {
  const password = String(plain ?? "");
  if (stored.startsWith("$2")) return bcrypt.compare(password, stored);
  if (stored.startsWith("$argon2")) return argon2.verify(stored, password);
  return false;
};
