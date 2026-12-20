import { createHmac, timingSafeEqual } from "node:crypto";
import { CommerceError, object } from "./commerce.ts";

export class RazorpayGateway {
  private keyId: string;
  private secret: string;
  private transport: typeof fetch;
  constructor(keyId = "", secret = "", transport: typeof fetch = fetch) { this.keyId = keyId; this.secret = secret; this.transport = transport; }
  get configured() { return /^rzp_(?:test|live)_[A-Za-z0-9]+$/.test(this.keyId) && this.secret.length >= 8; }
  get mode() { return this.configured ? this.keyId.startsWith("rzp_test_") ? "test" : "live" : "unconfigured"; }
  get identity() { this.require(); return this.keyId; }
  require() { if (!this.configured) throw new CommerceError("Razorpay is not configured. Add this project's gateway keys on the server.", 503); }
  async request(path: string, body?: unknown, idempotency?: { header: string; key: string }) {
    this.require();
    if (!/^\/[a-zA-Z0-9_/?=&-]+$/.test(path)) throw new CommerceError("Invalid provider request.", 500);
    let response: Response;
    try {
      response = await this.transport(`https://api.razorpay.com/v1${path}`, { method: body === undefined ? "GET" : "POST", headers: {
        Authorization: `Basic ${Buffer.from(`${this.keyId}:${this.secret}`).toString("base64")}`, "Content-Type": "application/json",
        ...(idempotency ? { [idempotency.header]: idempotency.key } : {}),
      }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000), redirect: "error", cache: "no-store" });
    } catch { throw new CommerceError("Provider outcome is unknown. The operation is saved for reconciliation; do not create a replacement request.", 503); }
    if (!response.ok) throw new CommerceError(`Razorpay rejected the request (${response.status}). Reconcile the saved operation before retrying.`, 502);
    try { return object(await response.json()); } catch { throw new CommerceError("The provider returned an unreadable response. Reconcile this operation.", 502); }
  }
}
export function verifySignature(raw: Uint8Array | string, signature: string | null, secret: string) {
  if (!secret || !signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}
