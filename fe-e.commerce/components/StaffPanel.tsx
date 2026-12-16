"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { UserPlus, Users, Pencil, Trash2, X } from "lucide-react";
import { createStaffAccount, fetchAccounts, type Account } from "@/lib/accounts";
import { DEFAULT_CAPACITY, KIND_LABEL, fetchAllDrivers, type DriverCard, type DriverKind } from "@/lib/dispatch";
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
  STAFF_ROLE_LABEL,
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

const errText = (e: unknown, fallback: string) => {
  const err = e as { message?: string; errors?: string[] };
  if (err?.errors?.length) return err.errors.join(". ");
  return err?.message || fallback;
};

function RoleSelect({ value, onChange }: { value: StaffRole; onChange: (r: StaffRole) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as StaffRole)} className={INPUT}>
      <option value="hub_staff">{STAFF_ROLE_LABEL.hub_staff}</option>
      <option value="shipper">{STAFF_ROLE_LABEL.shipper}</option>
    </select>
  );
}

/** Shipper or truck, and how many parcels they can hold. */
function VehicleFields({ value, onChange }: { value: Vehicle; onChange: (v: Vehicle) => void }) {
  return (
    <>
      <select
        value={value.kind}
        onChange={(e) => {
          const kind = e.target.value as DriverKind;
          onChange({ kind, capacity: DEFAULT_CAPACITY[kind] });
        }}
        aria-label="Loại người chở"
        className={INPUT}
      >
        {(Object.keys(KIND_LABEL) as DriverKind[]).map((k) => (
          <option key={k} value={k}>
            {KIND_LABEL[k]}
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
          aria-label="Sức chở"
          className={`${INPUT} w-24`}
        />
        kiện
      </label>
    </>
  );
}

const NEW_VEHICLE: Vehicle = { kind: "shipper", capacity: DEFAULT_CAPACITY.shipper };
const vehicleProblem = (v: Vehicle) => (v.capacity >= 1 && v.capacity <= 1000 ? null : "Sức chở cần từ 1 đến 1000 kiện.");

function HubSelect({ hubs, value, onChange }: { hubs: AdminHub[]; value: string; onChange: (c: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={INPUT}>
      <option value="">Chọn kho</option>
      {hubs.map((h) => (
        <option key={h.code} value={h.code}>
          {h.name} ({h.code})
        </option>
      ))}
    </select>
  );
}

/** Create a staff account and give it a job in one go. */
function CreateStaffForm({ hubs, onDone }: { hubs: AdminHub[]; onDone: () => Promise<void> }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<StaffRole>("shipper");
  const [vehicle, setVehicle] = useState<Vehicle>(NEW_VEHICLE);
  const [hubCode, setHubCode] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Same rules as user-service's validateRegister, so the server rarely says no.
  const problem =
    name.trim().length < 6
      ? "Tên cần ít nhất 6 ký tự."
      : !/^\S+@\S+\.\S+$/.test(email.trim())
        ? "Email chưa đúng định dạng."
        : password.length < 8
          ? "Mật khẩu cần ít nhất 8 ký tự."
          : !hubCode
            ? "Chọn kho làm việc."
            : role === "shipper"
              ? vehicleProblem(vehicle)
              : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (problem) return setMsg({ ok: false, text: problem });
    setBusy(true);
    setMsg(null);
    let created: { id: string; email: string } | null = null;
    try {
      created = await createStaffAccount({ name: name.trim(), email: email.trim(), password, role });
      await assign(role, created.id, hubCode, vehicle);
      setMsg({
        ok: true,
        text: `Đã tạo ${created.email} (${STAFF_ROLE_LABEL[role]}). Người này đăng nhập ở trang ${LOGIN_PAGE[role]} bằng mật khẩu vừa đặt.`,
      });
      setName("");
      setEmail("");
      setPassword("");
      await onDone();
    } catch (err) {
      setMsg({
        ok: false,
        text: created
          ? `Đã tạo tài khoản ${created.email} nhưng chưa gán được kho: ${errText(err, "lỗi không rõ")}. Gán lại ở ô bên cạnh.`
          : errText(err, "Không tạo được tài khoản."),
      });
      if (created) await onDone();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="border-2 border-deep-navy rounded-xl p-5 bg-surface-container-lowest">
      <h3 className="flex items-center gap-2 font-semibold text-on-surface mb-3">
        <UserPlus className="w-4 h-4" /> Tạo tài khoản nhân sự
      </h3>
      <div className="grid sm:grid-cols-2 gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Họ tên (≥ 6 ký tự)" className={INPUT} />
        <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email đăng nhập" type="email" className={INPUT} autoComplete="off" />
        <input value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Mật khẩu (≥ 8 ký tự)" type="text" className={INPUT} autoComplete="new-password" />
        <RoleSelect value={role} onChange={setRole} />
        {role === "shipper" && <VehicleFields value={vehicle} onChange={setVehicle} />}
        <div className="sm:col-span-2">
          <HubSelect hubs={hubs} value={hubCode} onChange={setHubCode} />
        </div>
      </div>
      <button type="submit" disabled={busy} className={`${BTN} mt-3`}>
        <UserPlus className="w-4 h-4" /> Tạo và gán
      </button>
      {msg && <p className={`text-sm mt-2 ${msg.ok ? "text-deep-navy" : "text-error"}`}>{msg.text}</p>}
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
  const [email, setEmail] = useState("");
  const [hubCode, setHubCode] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [vehicle, setVehicle] = useState<Vehicle>(NEW_VEHICLE);
  const picked = candidates.find((a) => a.email === email.trim().toLowerCase());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!picked) return setMsg({ ok: false, text: "Chọn một tài khoản có trong danh sách gợi ý." });
    if (!hubCode) return setMsg({ ok: false, text: "Chọn kho làm việc." });
    const role = picked.role as StaffRole;
    const problem = role === "shipper" ? vehicleProblem(vehicle) : null;
    if (problem) return setMsg({ ok: false, text: problem });
    setBusy(true);
    setMsg(null);
    try {
      await assign(role, picked.id, hubCode, vehicle);
      setMsg({ ok: true, text: `Đã gán ${picked.email} làm ${STAFF_ROLE_LABEL[role]}.` });
      setEmail("");
      await onDone();
    } catch (err) {
      setMsg({ ok: false, text: errText(err, "Không gán được.") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="border-2 border-deep-navy rounded-xl p-5 bg-surface-container-lowest">
      <h3 className="flex items-center gap-2 font-semibold text-on-surface mb-3">
        <Users className="w-4 h-4" /> Gán tài khoản có sẵn
      </h3>
      <div className="grid gap-2">
        <input
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          list="staff-candidates"
          placeholder="Gõ email hoặc tên để tìm"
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
            {picked.name} · {STAFF_ROLE_LABEL[picked.role as StaffRole]}
          </p>
        ) : (
          candidates.length === 0 && (
            <p className="text-xs text-on-surface-variant">Mọi tài khoản nhân sự đều đã có kho.</p>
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
        Gán
      </button>
      {msg && <p className={`text-sm mt-2 ${msg.ok ? "text-deep-navy" : "text-error"}`}>{msg.text}</p>}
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
  const [editing, setEditing] = useState(false);
  const [hubCode, setHubCode] = useState(row.hubCode);
  const [vehicle, setVehicle] = useState<Vehicle | undefined>(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      setEditing(false);
      await onDone();
    } catch (err) {
      setError(errText(err, "Thao tác thất bại."));
    } finally {
      setBusy(false);
    }
  }

  const save = () => {
    const problem = vehicle ? vehicleProblem(vehicle) : null;
    if (problem) return setError(problem);
    // What this page shows may be old by now; unchanged fields must not overwrite newer ones.
    void run(() => assign(row.role, row.userId, hubCode, vehicle && current ? changedFields(current, vehicle) : undefined));
  };

  const remove = () => {
    const who = row.email ?? row.userId;
    if (!window.confirm(`Gỡ ${who} (${STAFF_ROLE_LABEL[row.role]}) khỏi ${row.hubName}? Tài khoản vẫn còn và gán lại kho khác được.`)) return;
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
            Tài khoản không còn <span className="font-mono">{row.userId}</span>
          </div>
        )}
        {error && <div className="text-xs text-error mt-1">{error}</div>}
      </td>
      <td className="p-3">
        <span
          className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold ${
            row.role === "hub_staff" ? "bg-ice-blue text-deep-navy" : "bg-primary-container text-deep-navy"
          }`}
        >
          {STAFF_ROLE_LABEL[row.role]}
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
              Lưu
            </button>{" "}
            <button
              onClick={() => {
                setEditing(false);
                setHubCode(row.hubCode);
              }}
              disabled={busy}
              className={ICON_BTN}
              aria-label="Huỷ"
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
              <div className="text-xs text-on-surface-variant">
                {KIND_LABEL[current.kind]} · {current.capacity} kiện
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
              aria-label="Sửa"
              title="Sửa"
            >
              <Pencil className="w-4 h-4" />
            </button>
            <button onClick={remove} disabled={busy} className={ICON_BTN} aria-label="Gỡ khỏi kho" title="Gỡ khỏi kho">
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
  const [assignments, setAssignments] = useState<StaffAssignment[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [vehicles, setVehicles] = useState<Map<string, Vehicle>>(new Map());
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  // Fetch only; callers decide when to store, so the mount effect sets state
  // asynchronously (after the promise) rather than inside the effect body.
  const fetchAll = useCallback(() => Promise.all([fetchAdminStaff(), fetchAccounts(), fetchAllDrivers()]), []);
  const store = useCallback(([a, u, d]: [StaffAssignment[], Account[], DriverCard[]]) => {
    setAssignments(a);
    setAccounts(u);
    setVehicles(new Map(d.map((x) => [x.userId, { kind: x.kind, capacity: x.capacity }])));
    setError("");
  }, []);
  const fail = useCallback((e: unknown) => setError(errText(e, "Không tải được danh sách nhân sự.")), []);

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
      <h2 className="text-lg font-bold text-on-surface mb-3">Nhân sự vận chuyển</h2>
      {error && <p className="text-sm text-error mb-3">{error}</p>}

      <div className="grid lg:grid-cols-2 gap-6 mb-4">
        <CreateStaffForm hubs={hubs} onDone={refresh} />
        <AssignExistingForm hubs={hubs} candidates={candidates} onDone={refresh} />
      </div>

      <div className="border-2 border-deep-navy rounded-xl bg-surface-container-lowest overflow-x-auto">
        <div className="p-3 border-b border-outline-variant">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm theo tên, email hoặc kho"
            className={`${INPUT} w-full sm:w-80`}
          />
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-on-surface-variant border-b border-outline-variant">
              <th className="p-3">Nhân sự</th>
              <th className="p-3">Vai trò</th>
              <th className="p-3">Kho</th>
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
                  {rows.length === 0 ? "Chưa có nhân sự nào. Tạo tài khoản ở trên." : "Không có ai khớp từ khoá."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
