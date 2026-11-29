import "server-only";
import crypto from "node:crypto";

// Same scheme as the Tagex apps, so imported passwords keep working: scrypt$N$r$p$<salt-b64>$<hash-b64>.
const N = 16384, R = 8, P = 1, KEYLEN = 64;

export function hashPassword(password: string) {
  const salt = crypto.randomBytes(16);
  return new Promise<string>((resolve, reject) =>
    crypto.scrypt(password, salt, KEYLEN, { N, r: R, p: P, maxmem: 256 * 1024 * 1024 }, (err: Error | null, dk: Buffer) =>
      err ? reject(err) : resolve(`scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${dk.toString("base64")}`),
    ),
  );
}

/** Same rule as the Tagex apps: at least 12 characters with an uppercase letter, a lowercase letter and a digit. */
export function passwordProblem(pw: string) {
  if (pw.length < 12) return "Use at least 12 characters.";
  if (!/[A-Z]/.test(pw) || !/[a-z]/.test(pw) || !/\d/.test(pw)) return "Include an uppercase letter, a lowercase letter and a digit.";
  return null;
}

const WORDS = ["Copper", "Summit", "Solar", "Panel", "Volt", "Harbour", "Granite", "Falcon", "Meadow", "Cobalt", "Ridge", "Beacon"];
/** A readable temporary password such as Copper-Summit8241#. */
export function tempPassword() {
  const w = () => WORDS[crypto.randomInt(WORDS.length)];
  return `${w()}-${w()}${crypto.randomInt(1000, 9999)}#`;
}
