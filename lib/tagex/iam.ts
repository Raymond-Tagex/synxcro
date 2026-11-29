import "server-only";
import crypto from "node:crypto";
import { combineRoles, effectivePermissions, type Permissions, type Role } from "./permissions";

// READ-ONLY access to the Tagex Identity & Access base. SYNxCRO never writes to Airtable.
const TOKEN = () => process.env.TAGEX_IAM_AIRTABLE_TOKEN || "";
const BASE = () => process.env.TAGEX_IAM_BASE || "appVrQ4Nuwb9gk6Ip";
const USERS = () => process.env.TAGEX_IAM_USERS_TABLE || "tblCIDKFtir7xQsr9";
const LEVELS = () => process.env.TAGEX_IAM_LEVELS_TABLE || "tblkIysBGLDHaiXhI";

export const iamConfigured = () => Boolean(TOKEN());

async function airtable(path: string) {
  const res = await fetch(`https://api.airtable.com/v0/${BASE()}/${path}`, {
    headers: { Authorization: `Bearer ${TOKEN()}` },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Tagex identity lookup failed (${res.status})`);
  return res.json();
}

const esc = (v: string) => v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n\t]/g, " ");

export type IamUser = { id: string; fields: Record<string, any> };

export async function findUserByEmail(email: string): Promise<IamUser | null> {
  const formula = encodeURIComponent(`LOWER({Email}) = "${esc(email.toLowerCase().trim())}"`);
  const data = await airtable(`${USERS()}?maxRecords=1&filterByFormula=${formula}`);
  return data.records?.[0] ?? null;
}

async function loadLevel(id: string): Promise<Role> {
  const rec = await airtable(`${LEVELS()}/${id}`);
  return { id: rec.id, ...rec.fields };
}

/** The user's Access Levels merged into one role, with their Permission Overrides applied. */
export async function resolveAccess(user: IamUser) {
  const links = user.fields["Access Level"];
  if (!Array.isArray(links) || !links.length || links.length > 5) return null;
  const role = combineRoles(await Promise.all(links.map(loadLevel)));
  if (!role || role.Active === false) return null;
  const permissions: Permissions = effectivePermissions(role.Permissions, user.fields["Permission Overrides"]);
  return {
    roleName: String(role["Role Name"] || ""),
    canManageUsers: role["Can Manage Users"] === true,
    permissions,
    flags: {
      canEditPermissions: role["Can Edit Permissions"] === true,
      canDeleteRecords: role["Can Delete Records"] === true,
      canExportData: role["Can Export Data"] === true,
      canViewRestricted: role["Can View Restricted Documents"] === true && user.fields["Can View Restricted Documents"] === true,
      approvalLimit: Number(role["Approval Limit (R)"]) || 0,
      defaultScope: role["Default Record Scope"] ?? null,
    },
  };
}

function scrypt(password: string, salt: Buffer, keylen: number, N: number, r: number, p: number) {
  return new Promise<Buffer>((resolve, reject) =>
    crypto.scrypt(password, salt, keylen, { N, r, p, maxmem: 256 * 1024 * 1024 }, (err: Error | null, dk: Buffer) => (err ? reject(err) : resolve(dk))),
  );
}

/** Same format and check as Tagex: scrypt$N$r$p$<salt-b64>$<hash-b64>. */
export async function verifyPassword(password: string, stored: unknown) {
  try {
    if (!stored || typeof stored !== "string") return false;
    const parts = stored.split("$");
    if (parts.length !== 6 || parts[0] !== "scrypt") return false;
    const [, N, r, p, saltB64, hashB64] = parts;
    const expected = Buffer.from(hashB64, "base64");
    const dk = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length, Number(N), Number(r), Number(p));
    return dk.length === expected.length && crypto.timingSafeEqual(dk, expected);
  } catch {
    return false;
  }
}

/** Burn comparable time when the email doesn't exist, so timing doesn't reveal it. */
export async function dummyVerify(password: string) {
  await scrypt(password, crypto.randomBytes(16), 64, 16384, 8, 1).catch(() => null);
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function b32decode(s: string) {
  const clean = String(s).toUpperCase().replace(/=+$/, "").replace(/\s/g, "");
  let bits = "";
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx === -1) throw new Error("Invalid base32");
    bits += idx.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

function totpAt(secret: string, counter: number) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", b32decode(secret)).update(buf).digest();
  const off = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[off] & 0x7f) << 24) | (hmac[off + 1] << 16) | (hmac[off + 2] << 8) | hmac[off + 3];
  return String(code % 1_000_000).padStart(6, "0");
}

/** Same as Tagex: 6 digits, 30-second steps, one step either side for clock drift. */
export function verifyTotp(secret: string, code: string, window = 1) {
  const clean = String(code || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(clean)) return false;
  const step = Math.floor(Date.now() / 1000 / 30);
  let ok = false;
  try {
    for (let w = -window; w <= window; w++) {
      const a = Buffer.from(totpAt(secret, step + w));
      const b = Buffer.from(clean);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) ok = true;
    }
  } catch {
    return false;
  }
  return ok;
}

/** SYNxCRO's simple role for a Tagex member, used only for display and as a fallback. */
export function simpleRoleFor(access: { canManageUsers: boolean; permissions: Permissions }) {
  if (access.canManageUsers) return "owner";
  const rules = Object.values(access.permissions);
  if (rules.some((r) => r.edit || r.create)) return "office";
  return "viewer";
}

/** Every record in a table (read-only), following Airtable's paging. */
export async function listAll(table: "users" | "levels") {
  const id = table === "users" ? USERS() : LEVELS();
  const out: IamUser[] = [];
  let offset = "";
  do {
    const data = await airtable(`${id}?pageSize=100${offset ? `&offset=${encodeURIComponent(offset)}` : ""}`);
    out.push(...(data.records ?? []));
    offset = data.offset ?? "";
  } while (offset);
  return out;
}
