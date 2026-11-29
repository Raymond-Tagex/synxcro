// A faithful port of the Tagex permission engine (tagex-delivery-vercel/api/_lib/permissions.js):
// combineRoles, mergeRolePermissions and effectivePermissions. Same rules, same deny-by-default.
// Keep in step with the Tagex reference copy if Tagex changes how roles merge.

export const OPS = ["view", "create", "edit", "delete", "export", "cancel", "approve"] as const;
export type Op = (typeof OPS)[number];
export type FieldRules = { deny_read: string[]; deny_write: string[]; allow_write?: string[] };
export type ModuleRule = Partial<Record<Op, boolean>> & { fields?: FieldRules; [k: string]: unknown };
export type Permissions = Record<string, ModuleRule>;
export type Role = Record<string, any> & { id: string };

const SCOPE_ORDER = ["Awaiting My Signature", "Own Records Only", "Assigned Only", "All Records"];
const ROLE_FLAGS = ["Can Manage Users", "Can Edit Permissions", "Can Delete Records", "Can Export Data", "Can View Restricted Documents"];
const PASSTHROUGH = ["require_user_flag", "audit_every_read", "list_view", "signature_role", "signature_after", "handler"];

function parseJson(raw: unknown, fallback: any) {
  if (raw == null || raw === "") return fallback;
  if (typeof raw === "object") return raw;
  try {
    const v = JSON.parse(String(raw));
    return v && typeof v === "object" ? v : fallback;
  } catch {
    return fallback; // a corrupt Permissions blob denies, never opens up
  }
}

const intersect = (lists: string[][]) => (lists.length ? lists.reduce((a, b) => a.filter((x) => b.includes(x))) : []);

export function mergeRolePermissions(rawList: unknown[]): Permissions {
  const roles = rawList.map((r) => parseJson(r, null)).filter(Boolean) as Permissions[];
  const out: Permissions = {};
  const modules = new Set(roles.flatMap((r) => Object.keys(r)));
  for (const moduleKey of modules) {
    const holders = roles.map((r) => r[moduleKey]).filter((x) => x && typeof x === "object") as ModuleRule[];
    if (!holders.length) continue;
    const merged: ModuleRule = {};
    for (const op of OPS) merged[op] = holders.some((h) => h[op] === true);
    const readers = holders.filter((h) => h.view === true);
    const writers = holders.filter((h) => h.create === true || h.edit === true);
    const denies = (list: ModuleRule[], key: "deny_read" | "deny_write") =>
      intersect((list.length ? list : holders).map((h) => (h.fields && h.fields[key]) || []));
    const fields: FieldRules = { deny_read: denies(readers, "deny_read"), deny_write: denies(writers, "deny_write") };
    const writeLists = (writers.length ? writers : holders).map((h) => h.fields && h.fields.allow_write);
    if (writeLists.every(Array.isArray)) fields.allow_write = [...new Set((writeLists as string[][]).flat())];
    merged.fields = fields;
    for (const key of ["sensitivity_max", "export_sensitivity_max"]) {
      const caps = holders.map((h) => h[key]).filter(Boolean);
      if (caps.length) merged[key] = caps[0];
    }
    if (holders.every((h) => h.scope)) {
      const first = holders[0];
      merged.scope = first.scope;
      if ("signature_role" in first) merged.signature_role = first.signature_role;
      if ("signature_after" in first) merged.signature_after = first.signature_after;
    }
    if (holders.some((h) => h.require_user_flag === true)) merged.require_user_flag = true;
    if (holders.some((h) => h.audit_every_read === true)) merged.audit_every_read = true;
    if (holders.some((h) => h.handler === true)) merged.handler = true;
    const lv = holders.find((h) => "list_view" in h);
    if (lv) merged.list_view = lv.list_view;
    out[moduleKey] = merged;
  }
  return out;
}

/** Several Access Levels as one role, exactly as Tagex combines them. */
export function combineRoles(roles: Role[]): Role | null {
  const list = (roles || []).filter(Boolean);
  if (!list.length) return null;
  if (list.length === 1) return { ...list[0], ids: [list[0].id] };
  const live = list.filter((r) => r.Active !== false);
  if (!live.length) return { ...list[0], ids: list.map((r) => r.id), Active: false };
  if (live.length === 1) return { ...live[0], ids: [live[0].id] };
  const out: Role = {
    ...live[0],
    ids: live.map((r) => r.id),
    Active: true,
    "Role Name": live.map((r) => r["Role Name"]).filter(Boolean).join(" + "),
  };
  for (const f of ROLE_FLAGS) out[f] = live.some((r) => r[f] === true);
  out["Approval Limit (R)"] = Math.max(0, ...live.map((r) => Number(r["Approval Limit (R)"]) || 0));
  const scopes = live.map((r) => r["Default Record Scope"]).filter((s) => SCOPE_ORDER.includes(s));
  if (scopes.length) out["Default Record Scope"] = scopes.reduce((a, b) => (SCOPE_ORDER.indexOf(b) > SCOPE_ORDER.indexOf(a) ? b : a));
  else delete out["Default Record Scope"];
  out.Permissions = JSON.stringify(mergeRolePermissions(live.map((r) => r.Permissions)));
  return out;
}

function mergeFieldRules(base: Partial<FieldRules> = {}, override: Partial<FieldRules> = {}): FieldRules {
  const out: FieldRules = {
    deny_read: [...new Set([...(base.deny_read || []), ...(override.deny_read || [])])],
    deny_write: [...new Set([...(base.deny_write || []), ...(override.deny_write || [])])],
  };
  const a = base.allow_write;
  const b = override.allow_write;
  if (a && b) out.allow_write = a.filter((f) => b.includes(f));
  else if (a) out.allow_write = [...a];
  else if (b) out.allow_write = [...b];
  return out;
}

/** A role's Permissions with the user's Permission Overrides on top. Denies win; overrides never add a module. */
export function effectivePermissions(rolePermissionsRaw: unknown, userOverridesRaw: unknown): Permissions {
  const role = parseJson(rolePermissionsRaw, null) as Permissions | null;
  if (!role) return {};
  const overrides = (parseJson(userOverridesRaw, {}) || {}) as Permissions;
  const out: Permissions = {};
  for (const [moduleKey, roleRule] of Object.entries(role)) {
    if (!roleRule || typeof roleRule !== "object") continue;
    const ov = overrides[moduleKey];
    const merged: ModuleRule = {};
    for (const op of OPS) {
      const roleAllows = roleRule[op] === true;
      merged[op] = !ov || !(op in ov) ? roleAllows : ov[op] === true;
    }
    merged.fields = mergeFieldRules(roleRule.fields, ov && ov.fields);
    for (const key of ["sensitivity_max", "export_sensitivity_max"]) {
      if (roleRule[key]) merged[key] = roleRule[key];
      else if (ov && ov[key]) merged[key] = ov[key];
    }
    for (const flag of PASSTHROUGH) if (flag in roleRule) merged[flag] = roleRule[flag];
    if (roleRule.scope) merged.scope = roleRule.scope;
    if (ov && ov.scope) merged.scope = ov.scope;
    out[moduleKey] = merged;
  }
  return out;
}
