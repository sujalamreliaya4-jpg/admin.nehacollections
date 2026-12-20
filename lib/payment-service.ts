import { applyDemoPaymentEvent, getDemoPaymentSnapshot, isPayment, isPaymentSnapshot } from "./payments.ts";
import type { CustomerData } from "./customers.ts";
import type { Payment, PaymentEvent, PaymentSnapshot } from "./payments.ts";

// A live adapter returns the same records after authenticated API calls; gateway secrets stay on the server.
export interface PaymentService {
  source: "demo" | "live";
  load(): Promise<PaymentSnapshot>;
  capture(paymentId: string): Promise<Payment>;
  refund(paymentId: string, reason: string): Promise<Payment>;
}

export function createDemoPaymentService(data: CustomerData, events: PaymentEvent[], onCommit: (event: PaymentEvent) => void): PaymentService {
  let current = data;
  let history = [...events];
  const snapshot = () => getDemoPaymentSnapshot(current, history);
  const mutate = (paymentId: string, type: PaymentEvent["type"], reason: string) => {
    const payment = snapshot().records.find((item) => item.id === paymentId);
    if (!payment) throw new Error("Payment not found. Refresh the list and try again.");
    const event: PaymentEvent = { id: crypto.randomUUID(), orderId: payment.orderId, type, reason: reason.trim(), at: new Date().toISOString() };
    const next = applyDemoPaymentEvent(current, event);
    onCommit(event);
    current = next;
    history = [...history, event];
    return snapshot().records.find((item) => item.id === paymentId)!;
  };
  return {
    source: "demo",
    async load() { return snapshot(); },
    async capture(id) { return mutate(id, "captured", "Demo payment confirmed by admin"); },
    async refund(id, reason) { return mutate(id, "refunded", reason); },
  };
}

export function createApiPaymentService(csrfToken: string, onCommit?: () => void): PaymentService {
  if (!csrfToken.trim()) throw new Error("Sign in before managing payments.");
  async function request(path: string, action?: "capture" | "refund", paymentId?: string, reason?: string) {
    const response = await fetch(`/api/admin/payments${path}`, {
      method: action ? "POST" : "GET", credentials: "same-origin", cache: "no-store",
      headers: action ? { "Content-Type": "application/json", "X-CSRF-Token": csrfToken, "Idempotency-Key": `payment-${action}-${paymentId}` } : { Accept: "application/json" },
      ...(action ? { body: JSON.stringify(action === "refund" ? { reason } : {}) } : {}),
    });
    const data: unknown = await response.json();
    if (!response.ok) throw new Error(data && typeof data === "object" && "error" in data ? String(data.error) : `Payment request failed (${response.status}). Refresh and try again.`);
    return data;
  }
  async function mutate(id: string, action: "capture" | "refund", reason?: string) {
    if (!/^[\w-]{1,100}$/.test(id)) throw new Error("Invalid payment ID.");
    const trimmed = reason?.trim();
    if (action === "refund" && (!trimmed || trimmed.length < 3 || trimmed.length > 500)) throw new Error("Enter a refund reason of 3–500 characters.");
    const payment = await request(`/${encodeURIComponent(id)}/${action}`, action, id, trimmed);
    if (!isPayment(payment) || payment.id !== id) throw new Error("The server returned an invalid payment. Refresh before trying again.");
    onCommit?.();
    return payment;
  }
  return {
    source: "live",
    async load() {
      const snapshot = await request("");
      if (!isPaymentSnapshot(snapshot) || snapshot.source !== "live") throw new Error("The server returned invalid payment data.");
      return snapshot;
    },
    capture(id) { return mutate(id, "capture"); },
    refund(id, reason) { return mutate(id, "refund", reason); },
  };
}
