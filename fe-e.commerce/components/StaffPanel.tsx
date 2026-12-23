"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { UserPlus, Users, Pencil, Trash2, X } from "lucide-react";
import { createStaffAccount, fetchAccounts, type Account } from "@/lib/accounts";
import { DEFAULT_CAPACITY, fetchAllDrivers, type DriverCard, type DriverKind } from "@/lib/dispatch";
import { changedFields } from "@/lib/dispatchView";
import {
  assignHubStaff,
  assignShipper,
  fetchAdminStaff,
  removeHubStaff,
  removeShipper,
  type AdminHub,
} from "@/lib/tracking";
import {
  buildStaffRows,
  filterStaffRows,
  unassignedStaff,
  type StaffAssignment,
  type StaffRole,
  type StaffRow,
} from "@/lib/staff";

const INPUT =
  "h-10 px-3 border-2 border-deep-navy/20 rounded-lg bg-white text-sm text-on-surface focus:border-primary-container outline-none";
const BTN =
  "inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary-container text-deep-navy text-sm font-bold border-2 border-transparent hover:border-deep-navy disabled:opacity-50";
const ICON_BTN =
  "p-2 rounded-lg border-2 border-transparent text-deep-navy hover:border-deep-navy/30 disabled:opacity-50";

/** Vehicle details of a new driver; hub staff have none, and moving someone keeps theirs. */
type Vehicle = { kind: DriverKind; capacity: number };
const assign = (role: StaffRole, userId: string, hubCode: string, vehicle?: Partial<Vehicle>) =>
  role === "hub_staff" ? assignHubStaff(userId, hubCode) : assignShipper(userId, hubCode, vehicle);
const unassign = (role: StaffRole, userId: string) =>
  role === "hub_staff" ? removeHubStaff(userId) : removeShipper(userId);

const LOGIN_PAGE: Record<StaffRole, string> = { hub_staff: "/hub/login", shipper: "/shipper/login" };

/** Server text as it came ("" when it gave none; callers then show their own fallback). */
const errText = (e: unknown) => {
  const err = e as { message?: string; errors?: string[] };
  if (err?.errors?.length) return err.errors.join(". ");
  return err?.message ?? "";
};

/** Why a form can't be sent yet; translated where shown. */
type Problem = "name" | "email" | "password" | "hub" | "capacity" | "pick";
/** A form's result line, kept as data and translated at render. */
type Msg =
  | { kind: "problem"; problem: Problem }
  | { kind: "created"; email: string; role: StaffRole }
  | { kind: "partial"; email: string; detail: string }
  | { kind: "assigned"; email: string; role: StaffRole }
  | { kind: "failed"; detail: string; fallback: "create.failed" | "assign.failed" };

/** An <option> cannot take a CSS class for its first letter, so capitalise here. */
const capitalized = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

function RoleSelect({ value, onChange }: { value: StaffRole; onChange: (r: StaffRole) => void }) {
  const t = useTranslations("admin.staff");
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as StaffRole)} className={INPUT}>
      <option value="hub_staff">{t("role.hub_staff")}</option>
      <option value="shipper">{t("role.shipper")}</option>
    </select>
  );
}

/** Shipper or truck, and how many parcels they can hold. */
function VehicleFields({ value, onChange }: { value: Vehicle; onChange: (v: Vehicle) => void }) {
  const t = useTranslations("admin.staff");
  const tk = useTranslations("dispatch.kind");
  return (
    <>
      <select
        value={value.kind}
        onChange={(e) => {
          const kind = e.target.value as DriverKind;
          onChange({ kind, capacity: DEFAULT_CAPACITY[kind] });
        }}
        aria-label={t("kindAria")}
        className={INPUT}
      >
        {(Object.keys(DEFAULT_CAPACITY) as DriverKind[]).map((k) => (
          <option key={k} value={k}>
            {capitalized(tk(k))}
          </option>
        ))}
      </select>
      <label className="flex items-center gap-2 text-sm text-on-surface-variant">
        <input
          type="number"
          min={1}
          max={1000}
          value={value.capacity || ""}
          onChange={(e) => onChange({ ...value, capacity: Math.trunc(Number(e.target.value)) })}
          aria-label={t("capacityAria")}
          className={`${INPUT} w-24`}
        />
        {t("parcelsUnit")}
      </label>
    </>
  );
}

const NEW_VEHICLE: Vehicle = { kind: "shipper", capacity: DEFAULT_CAPACITY.shipper };
const vehicleProblem = (v: Vehicle): Problem | null => (v.capacity >= 1 && v.capacity <= 1000 ? null : "capacity");

function HubSelect({ hubs, value, onChange }: { hubs: AdminHub[]; value: string; onChange: (c: string) => void }) {
  const t = useTranslations("admin.staff");
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={INPUT}>
      <option value="">{t("hubPlaceholder")}</option>
      {hubs.map((h) => (
        <option key={h.code} value={h.code}>
          {h.name} ({h.code})
        </option>
      ))}
    </select>
  );
}

/** The result line of a form, in the current language. */
function MsgLine({ msg }: { msg: Msg }) {
  const t = useTranslations("admin.staff");
  const role = (r: StaffRole) => t(`role.${r}`);
  const text =
    msg.kind === "problem"
      ? t(`problem.${msg.problem}`)
      : msg.kind === "created"
        ? t("create.done", { email: msg.email, role: role(msg.role), page: LOGIN_PAGE[msg.role] })
        : msg.kind === "partial"
          ? t("create.partial", { email: msg.email, detail: msg.detail || t("create.unknownError") })
          : msg.kind === "assigned"
            ? t("assign.done", { email: msg.email, role: role(msg.role) })
            : msg.detail || t(msg.fallback === "create.failed" ? "create.failed" : "assign.failed");
  const ok = msg.kind === "created" || msg.kind === "assigned";
  return <p className={`text-sm mt-2 ${ok ? "text-deep-navy" : "text-error"}`}>{text}</p>;
}

/** Create a staff account and give it a job in one go. */
function CreateStaffForm({ hubs, onDone }: { hubs: AdminHub[]; onDone: () => Promise<void> }) {
  const t = useTranslations("admin.staff");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<StaffRole>("shipper");
  const [vehicle, setVehicle] = useState<Vehicle>(NEW_VEHICLE);
  const [hubCode, setHubCode] = useState("");
  const [msg, setMsg] = useState<Msg | null>(null);
  const [busy, setBusy] = useState(false);

  // Same rules as user-service's validateRegister, so the server rarely says no.
  const problem: Problem | null =
    name.trim().length < 6
      ? "name"
      : !/^\S+@\S+\.\S+$/.test(email.trim())
        ? "email"
        : password.length < 8
          ? "password"
          : !hubCode
            ? "hub"
            : role === "shipper"
              ? vehicleProblem(vehicle)
              : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (problem) return setMsg({ kind: "problem", problem });
    setBusy(true);
    setMsg(null);
    let created: { id: string; email: string } | null = null;
    try {
      created = await createStaffAccount({ name: name.trim(), email: email.trim(), password, role });
      await assign(role, created.id, hubCode, vehicle);
      setMsg({ kind: "created", email: created.email, role });
      setName("");
      setEmail("");
      setPassword("");
      await onDone();
    } catch (err) {
      setMsg(
        created
          ? { kind: "partial", email: created.email, detail: errText(err) }
          : { kind: "failed", detail: errText(err), fallback: "create.failed" },
      );
      if (created) await onDone();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="border-2 border-deep-navy rounded-xl p-5 bg-surface-container-lowest">
      <h3 className="flex items-center gap-2 font-semibold text-on-surface mb-3">
        <UserPlus className="w-4 h-4" /> {t("create.title")}
      </h3>
      <div className="grid sm:grid-cols-2 gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("create.namePlaceholder")} className={INPUT} />
        <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t("create.emailPlaceholder")} type="email" className={INPUT} autoComplete="off" />
        <input value={password} onChange={(e) => setPassword(e.target.value)} placeholder={t("create.passwordPlaceholder")} type="text" className={INPUT} autoComplete="new-password" />
        <RoleSelect value={role} onChange={setRole} />
        {role === "shipper" && <VehicleFields value={vehicle} onChange={setVehicle} />}
        <div className="sm:col-span-2">
          <HubSelect hubs={hubs} value={hubCode} onChange={setHubCode} />
        </div>
      </div>
      <button type="submit" disabled={busy} className={`${BTN} mt-3`}>
        <UserPlus className="w-4 h-4" /> {t("create.submit")}
      </button>
      {msg && <MsgLine msg={msg} />}
    </form>
  );
}

/** Give a hub to a staff account that has none, picked by email. Its role is the account's own. */
function AssignExistingForm({
  hubs,
  candidates,
  onDone,
}: {
  hubs: AdminHub[];
  candidates: Account[];
  onDone: () => Promise<void>;
}) {
  const t = useTranslations("admin.staff");
  const [email, setEmail] = useState("");
  const [hubCode, setHubCode] = useState("");
  const [msg, setMsg] = useState<Msg | null>(null);
  const [busy, setBusy] = useState(false);
  const [vehicle, setVehicle] = useState<Vehicle>(NEW_VEHICLE);
  const picked = candidates.find((a) => a.email === email.trim().toLowerCase());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!picked) return setMsg({ kind: "problem", problem: "pick" });
    if (!hubCode) return setMsg({ kind: "problem", problem: "hub" });
    const role = picked.role as StaffRole;
    const problem = role === "shipper" ? vehicleProblem(vehicle) : null;
    if (problem) return setMsg({ kind: "problem", problem });
    setBusy(true);
    setMsg(null);
    try {
      await assign(role, picked.id, hubCode, vehicle);
      setMsg({ kind: "assigned", email: picked.email, role });
      setEmail("");
      await onDone();
    } catch (err) {
      setMsg({ kind: "failed", detail: errText(err), fallback: "assign.failed" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="border-2 border-deep-navy rounded-xl p-5 bg-surface-container-lowest">
      <h3 className="flex items-center gap-2 font-semibold text-on-surface mb-3">
        <Users className="w-4 h-4" /> {t("assign.title")}
      </h3>
      <div className="grid gap-2">
        <input
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          list="staff-candidates"
          placeholder={t("assign.searchPlaceholder")}
          className={INPUT}
          autoComplete="off"
        />
        <datalist id="staff-candidates">
          {candidates.map((a) => (
            <option key={a.id} value={a.email}>
              {a.name}
            </option>
          ))}
        </datalist>
        {picked ? (
          <p className="text-xs text-on-surface-variant">
            {picked.name} · {t(`role.${picked.role as StaffRole}`)}
          </p>
        ) : (
          candidates.length === 0 && (
            <p className="text-xs text-on-surface-variant">{t("assign.allAssigned")}</p>
          )
        )}
        {picked?.role === "shipper" && (
          <div className="flex flex-wrap gap-2">
            <VehicleFields value={vehicle} onChange={setVehicle} />
          </div>
        )}
        <HubSelect hubs={hubs} value={hubCode} onChange={setHubCode} />
      </div>
      <button type="submit" disabled={busy} className={`${BTN} mt-3`}>
        {t("assign.submit")}
      </button>
      {msg && <MsgLine msg={msg} />}
    </form>
  );
}

function StaffRowView({
  row,
  current,
  hubs,
  onDone,
}: {
  row: StaffRow;
  /** Kind and capacity of a driver; undefined for hub staff. */
  current?: Vehicle;
  hubs: AdminHub[];
  onDone: () => Promise<void>;
}) {
  const t = useTranslations("admin.staff");
  const tk = useTranslations("dispatch.kind");
  const tc = useTranslations("common");
  const [editing, setEditing] = useState(false);
  const [hubCode, setHubCode] = useState(row.hubCode);
  const [vehicle, setVehicle] = useState<Vehicle | undefined>(current);
  const [busy, setBusy] = useState(false);
  // null = fine; { problem } = a client-side check (translated at render); { text } = server message ("" shows the fallback).
  const [error, setError] = useState<{ problem: Problem } | { text: string } | null>(null);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setEditing(false);
      await onDone();
    } catch (err) {
      setError({ text: errText(err) });
    } finally {
      setBusy(false);
    }
  }

  const save = () => {
    const problem = vehicle ? vehicleProblem(vehicle) : null;
    if (problem) return setError({ problem });
    // What this page shows may be old by now; unchanged fields must not overwrite newer ones.
    void run(() => assign(row.role, row.userId, hubCode, vehicle && current ? changedFields(current, vehicle) : undefined));
  };

  const remove = () => {
    const who = row.email ?? row.userId;
    if (!window.confirm(t("row.confirmRemove", { who, role: t(`role.${row.role}`), hub: row.hubName }))) return;
    void run(() => unassign(row.role, row.userId));
  };

  return (
    <tr className="border-b border-outline-variant last:border-0 align-middle">
      <td className="p-3">
        {row.name ? (
          <>
            <div className="font-semibold text-on-surface capitalize">{row.name}</div>
            <div className="text-xs text-on-surface-variant">{row.email}</div>
          </>
        ) : (
          <div className="text-xs text-on-surface-variant">
            {t("row.accountGone")} <span className="font-mono">{row.userId}</span>
          </div>
        )}
        {error && (
          <div className="text-xs text-error mt-1">
            {"problem" in error ? t(`problem.${error.problem}`) : error.text || t("row.actionFailed")}
          </div>
        )}
      </td>
      <td className="p-3">
        <span
          className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold ${
            row.role === "hub_staff" ? "bg-ice-blue text-deep-navy" : "bg-primary-container text-deep-navy"
          }`}
        >
          {t(`role.${row.role}`)}
        </span>
      </td>
      {editing ? (
        <>
          <td className="p-3">
            <div className="flex flex-wrap gap-2">
              <HubSelect hubs={hubs} value={hubCode} onChange={setHubCode} />
              {vehicle && <VehicleFields value={vehicle} onChange={setVehicle} />}
            </div>
          </td>
          <td className="p-3 whitespace-nowrap">
            <button onClick={save} disabled={busy || !hubCode} className={BTN}>
              {t("row.save")}
            </button>{" "}
            <button
              onClick={() => {
                setEditing(false);
                setHubCode(row.hubCode);
              }}
              disabled={busy}
              className={ICON_BTN}
              aria-label={tc("cancel")}
            >
              <X className="w-4 h-4" />
            </button>
          </td>
        </>
      ) : (
        <>
          <td className="p-3">
            {row.hubName} <span className="font-mono text-xs text-on-surface-variant">({row.hubCode})</span>
            {current && (
              <div className="text-xs text-on-surface-variant first-letter:uppercase">
                {t("capacityLine", { kind: tk(current.kind), count: current.capacity })}
              </div>
            )}
          </td>
          <td className="p-3 whitespace-nowrap">
            <button
              onClick={() => {
                setHubCode(row.hubCode);
                setVehicle(current);
                setEditing(true);
              }}
              disabled={busy}
              className={ICON_BTN}
              aria-label={t("row.edit")}
              title={t("row.edit")}
            >
              <Pencil className="w-4 h-4" />
            </button>
            <button onClick={remove} disabled={busy} className={ICON_BTN} aria-label={t("row.remove")} title={t("row.remove")}>
              <Trash2 className="w-4 h-4" />
            </button>
          </td>
        </>
      )}
    </tr>
  );
}

/** Admin staff management: who works at which hub, as whom. */
export default function StaffPanel({
  hubs,
  version,
  onChange,
}: {
  hubs: AdminHub[];
  /** Changes when something elsewhere on the page altered a driver. */
  version: number;
  onChange?: () => void;
}) {
  const t = useTranslations("admin.staff");
  const [assignments, setAssignments] = useState<StaffAssignment[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [vehicles, setVehicles] = useState<Map<string, Vehicle>>(new Map());
  const [query, setQuery] = useState("");
  // Raw server text ("" = none given); the fallback is picked at render. null = no error.
  const [error, setError] = useState<string | null>(null);

  // Fetch only; callers decide when to store, so the mount effect sets state
  // asynchronously (after the promise) rather than inside the effect body.
  const fetchAll = useCallback(() => Promise.all([fetchAdminStaff(), fetchAccounts(), fetchAllDrivers()]), []);
  const store = useCallback(([a, u, d]: [StaffAssignment[], Account[], DriverCard[]]) => {
    setAssignments(a);
    setAccounts(u);
    setVehicles(new Map(d.map((x) => [x.userId, { kind: x.kind, capacity: x.capacity }])));
    setError(null);
  }, []);
  const fail = useCallback((e: unknown) => setError(errText(e)), []);

  const load = useCallback(() => fetchAll().then(store, fail), [fetchAll, store, fail]);

  useEffect(() => {
    let alive = true;
    fetchAll().then(
      (data) => alive && store(data),
      (e) => alive && fail(e),
    );
    return () => {
      alive = false;
    };
  }, [fetchAll, store, fail, version]);

  // After a change: reload this table and let the page refresh its hub table.
  const refresh = useCallback(async () => {
    await load();
    onChange?.();
  }, [load, onChange]);

  const rows = useMemo(() => buildStaffRows(assignments, accounts), [assignments, accounts]);
  const candidates = useMemo(() => unassignedStaff(accounts, assignments), [accounts, assignments]);
  const shown = useMemo(() => filterStaffRows(rows, query), [rows, query]);

  return (
    <section className="mb-6">
      <h2 className="text-lg font-bold text-on-surface mb-3">{t("title")}</h2>
      {error !== null && <p className="text-sm text-error mb-3">{error || t("loadError")}</p>}

      <div className="grid lg:grid-cols-2 gap-6 mb-4">
        <CreateStaffForm hubs={hubs} onDone={refresh} />
        <AssignExistingForm hubs={hubs} candidates={candidates} onDone={refresh} />
      </div>

      <div className="border-2 border-deep-navy rounded-xl bg-surface-container-lowest overflow-x-auto">
        <div className="p-3 border-b border-outline-variant">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("search")}
            className={`${INPUT} w-full sm:w-80`}
          />
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-on-surface-variant border-b border-outline-variant">
              <th className="p-3">{t("columns.staff")}</th>
              <th className="p-3">{t("columns.role")}</th>
              <th className="p-3">{t("columns.hub")}</th>
              <th className="p-3 w-28"></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <StaffRowView key={`${r.role}:${r.userId}`} row={r} current={vehicles.get(r.userId)} hubs={hubs} onDone={refresh} />
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={4} className="p-6 text-center text-on-surface-variant">
                  {rows.length === 0 ? t("empty") : t("noMatch")}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
