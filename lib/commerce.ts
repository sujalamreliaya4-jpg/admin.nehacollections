import type { CustomerData } from "./customers.ts";
import type { LicenseStore } from "./licenses.ts";

export class CommerceError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
export type CommerceActor = { id: string; name: string; email: string; role: string; sessionId: string };
export type PayoutPolicy = { id: string; commissionBps: number; anchorLocal: string; timezone: string; enabled: boolean; createdAt: string };
export type CommerceSnapshot = { source: "database"; customers: CustomerData; licenses: LicenseStore; csrfToken: string; gateway: { configured: boolean; mode: string } };

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CommerceError("Send an object with the required details.");
  return value as Record<string, unknown>;
}
export function text(value: unknown, label: string, max = 100, min = 1) {
  if (typeof value !== "string" || value.trim().length < min || value.trim().length > max || /[\u0000-\u001f\u007f]/.test(value)) throw new CommerceError(`Enter a valid ${label} (${min}–${max} characters).`);
  return value.trim();
}
export function identifier(value: unknown, label = "ID") {
  const result = text(value, label);
  if (!/^[\w-]+$/.test(result)) throw new CommerceError(`Choose a valid ${label}.`);
  return result;
}
export function customerInput(value: unknown) {
  const input = object(value), name = text(input.name, "customer name"), email = text(input.email, "email", 254).toLowerCase(), country = text(input.country, "country", 80);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new CommerceError("Enter a valid email address.");
  return { name, email, country };
}

function localParts(instant: Date, timezone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(instant).reduce((parts, part) => ({ ...parts, [part.type]: part.value }), {} as Record<string, string>);
}
function localStamp(instant: Date, timezone: string) {
  const p = localParts(instant, timezone);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
export function cycleInstant(anchorLocal: string, timezone: string, cycle: number) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(anchorLocal) || !Number.isInteger(cycle) || cycle < 0) throw new CommerceError("Choose a valid first cycle date and time.");
  const wall = new Date(`${anchorLocal}:00Z`);
  if (!Number.isFinite(+wall) || wall.toISOString().slice(0, 16) !== anchorLocal) throw new CommerceError("Choose a valid calendar date.");
  wall.setUTCDate(wall.getUTCDate() + cycle * 15);
  const target = wall.toISOString().slice(0, 16), matches: number[] = [];
  try {
    for (const offset of [-86400000, 0, 86400000]) {
      const probe = new Date(+wall + offset);
      const local = new Date(`${localStamp(probe, timezone)}:00Z`);
      const candidate = +wall - (+local - +probe);
      if (localStamp(new Date(candidate), timezone) === target) matches.push(candidate);
    }
  } catch { throw new CommerceError("Choose an IANA timezone, such as Asia/Kolkata."); }
  if (!matches.length) throw new CommerceError("That cycle time does not exist in this timezone. Choose a time outside the daylight-saving transition.");
  return new Date(Math.min(...matches)).toISOString();
}
export function policyInput(value: unknown) {
  const input = object(value), commission = String(input.commissionPercent ?? "");
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(commission) || Number(commission) > 100) throw new CommerceError("Set commission from 0 to 100 percent, with at most two decimals.");
  const anchorLocal = text(input.anchorLocal, "first cycle time", 16), timezone = text(input.timezone, "timezone", 80);
  const first = Date.parse(cycleInstant(anchorLocal, timezone, 0));
  if (first < Date.UTC(2020, 0, 1) || first > Date.now() + 2 * 366 * 86400000) throw new CommerceError("Choose a cycle anchor between 2020 and the next two years.");
  if (typeof input.enabled !== "boolean") throw new CommerceError("Choose whether scheduling is enabled.");
  return { commissionBps: Math.round(Number(commission) * 100), anchorLocal, timezone, enabled: input.enabled };
}
