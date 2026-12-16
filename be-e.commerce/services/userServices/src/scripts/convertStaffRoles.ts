/**
 * Move accounts that already work at a hub or as a shipper from the buyer role
 * to their own role. They are signed out and then sign in at their own portal.
 * Only buyer accounts are changed; everything else is reported and left alone.
 *
 * Without --apply it only prints what would happen. After a build:
 *   node dist/scripts/convertStaffRoles.js --hub-staff=id,id --shippers=id,id [--apply]
 */
import "dotenv/config";
import { parseArgs } from "node:util";
import { eq, inArray } from "drizzle-orm";
import { closeDb, getDb } from "../db/client";
import { isUuid } from "../db/pgErrors";
import { roles, users } from "../db/schema";
import { StaffRole, getRoleId } from "../services/role.services";

export type Conversion = {
  id: string;
  email: string | null;
  result: "convert" | "already" | "not_found" | "both_roles" | "not_buyer";
};

const normalize = (ids: string[]) => [...new Set(ids.map((id) => id.trim().toLowerCase()).filter(Boolean))];

export const convertStaffRoles = async (
  input: { hubStaff: string[]; shippers: string[] },
  apply: boolean,
): Promise<Conversion[]> => {
  const hubStaff = normalize(input.hubStaff);
  const shippers = normalize(input.shippers);
  const both = new Set(hubStaff.filter((id) => shippers.includes(id)));
  const wanted = new Map<string, StaffRole>();
  for (const id of hubStaff) wanted.set(id, "hub_staff");
  for (const id of shippers) if (!both.has(id)) wanted.set(id, "shipper");

  return getDb().transaction(async (tx) => {
    const rows = await tx
      .select({ id: users.id, email: users.email, role: roles.name })
      .from(users)
      .innerJoin(roles, eq(roles.id, users.roleId))
      .where(inArray(users.id, [...wanted.keys()].filter(isUuid)))
      .for("update", { of: users });
    const byId = new Map(rows.map((r) => [r.id, r]));

    const report: Conversion[] = [];
    for (const [id, role] of wanted) {
      const user = byId.get(id);
      const result = !user
        ? "not_found"
        : both.has(id)
          ? "both_roles"
          : user.role === role
            ? "already"
            : user.role === "user"
              ? "convert"
              : "not_buyer";
      report.push({ id, email: user?.email ?? null, result });
      if (result !== "convert" || !apply) continue;

      const roleId = await getRoleId(role, tx);
      if (!roleId) throw new Error(`Role ${role} is missing: run the migrations first`);
      await tx
        .update(users)
        .set({ roleId, refreshToken: null, twoFactorEnabled: false })
        .where(eq(users.id, id));
    }
    return report;
  });
};

if (require.main === module) {
  const run = async () => {
    const { values } = parseArgs({
      options: {
        "hub-staff": { type: "string", default: "" },
        shippers: { type: "string", default: "" },
        apply: { type: "boolean", default: false },
      },
    });
    const list = (value: string) => value.split(",");
    const report = await convertStaffRoles(
      { hubStaff: list(values["hub-staff"]), shippers: list(values.shippers) },
      values.apply,
    );
    console.table(report);
    console.log(values.apply ? "Applied." : "Dry run: nothing was changed. Add --apply to convert.");
  };
  run()
    .catch((err) => {
      console.error("[convertStaffRoles] error:", err);
      process.exitCode = 1;
    })
    .finally(closeDb);
}
