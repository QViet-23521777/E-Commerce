// Error codes the admin-register API route adds next to its `message`.
// No imports, so node --test can load it.

export const ADMIN_REGISTER_CODES = {
  misconfigured: "SERVER_MISCONFIGURED",
  invalidSecret: "INVALID_SECRET",
  gatewayUnreachable: "GATEWAY_UNREACHABLE",
  missingFields: "MISSING_FIELDS",
} as const;

export type AdminRegisterErrorKey = keyof typeof ADMIN_REGISTER_CODES;

/** Sub-key of `admin.register.errors.*` for a route code, or null for any other code. */
export function adminRegisterErrorKey(code: string | undefined): AdminRegisterErrorKey | null {
  for (const key of Object.keys(ADMIN_REGISTER_CODES) as AdminRegisterErrorKey[]) {
    if (ADMIN_REGISTER_CODES[key] === code) return key;
  }
  return null;
}
