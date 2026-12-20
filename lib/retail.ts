import { CommerceError, identifier, object, text } from "./commerce.ts";

export const fulfillmentStatuses = ["New", "Confirmed", "Packed", "Ready to ship", "Shipped", "Out for delivery", "Delivered", "Delivery failed", "Cancelled"] as const;
export type FulfillmentStatus = typeof fulfillmentStatuses[number];
export type DeliveryAddress = { name: string; phone: string; line1: string; line2: string; city: string; state: string; pin: string };
export type CartLine = { productId: string; variantId?: string; quantity: number };
export const cartLineKey = (line: CartLine) => `${line.productId}:${line.variantId ?? ""}`;
export type RetailProduct = { id: string; name: string; category: string; sku: string; stock: number; pricePaise: number; status: string; archived: boolean; slug: string; seo?: import("./catalog").CatalogSeo; details: import("./product-details").ProductDetails; variants: import("./product-details").ProductVariant[] };
export type RetailItem = CartLine & { name: string; sku: string; unitPaise: number };
export type ShippingSettings = { configured: boolean; flatPaise: number; freeAbovePaise: number | null; pickupName: string; pickupPhone: string; pickupAddress: string; pickupPin: string; version: number };
export type Shipment = { courier: string; awb: string; trackingUrl: string; labelUrl: string; weightGrams: number; lengthCm: number; widthCm: number; heightCm: number };
export type RetailOrder = { id: string; customerId: string; customerName: string; email: string; address: DeliveryAddress; items: RetailItem[]; subtotalPaise: number; shippingPaise: number; totalPaise: number; status: FulfillmentStatus; paymentStatus: "Pending" | "Paid"; paymentReference: string; shipment: Shipment; createdAt: string; updatedAt: string; version: number; history: { at: string; detail: string }[] };
export const emptyShipment: Shipment = { courier: "", awb: "", trackingUrl: "", labelUrl: "", weightGrams: 0, lengthCm: 0, widthCm: 0, heightCm: 0 };
export const emptyShipping: ShippingSettings = { configured: false, flatPaise: 0, freeAbovePaise: null, pickupName: "Neha Collection", pickupPhone: "", pickupAddress: "", pickupPin: "", version: 1 };
export function whole(value: unknown, label: string, min = 0, max = 1000000) {
  if (!/^(0|[1-9][0-9]*)$/.test(String(value)) || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) throw new CommerceError(`${label} must be a whole number from ${min} to ${max}.`);
  return Number(value);
}
export function paise(value: unknown, label: string) {
  if (typeof value !== "string" && typeof value !== "number") throw new CommerceError(`Enter ${label} in INR.`);
  const amount = String(value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || Number(amount) > 1000000) throw new CommerceError(`${label} must be 0–1000000 INR with up to two decimals.`);
  const [rupees, fraction = ""] = amount.split(".");
  return Number(rupees) * 100 + Number(fraction.padEnd(2, "0"));
}
export function cartLines(value: unknown): CartLine[] {
  if (!Array.isArray(value) || value.length > 100) throw new CommerceError("Choose up to 100 different products.");
  const used = new Set<string>();
  return value.map(value => {
    const line = object(value), productId = identifier(line.productId, "product");
    const variantId = line.variantId === undefined || line.variantId === "" ? undefined : identifier(line.variantId,"variant"), key=cartLineKey({productId,variantId,quantity:1});
    if (used.has(key)) throw new CommerceError("Combine duplicate products into one quantity.");
    used.add(key);
    return { productId, ...(variantId ? {variantId} : {}), quantity: whole(line.quantity, "Quantity", 1, 999) };
  });
}
export function deliveryAddress(value: unknown): DeliveryAddress {
  const input = object(value);
  const phone = text(input.phone, "phone", 20).replace(/[\s()-]/g, ""), pin = text(input.pin, "PIN code", 6);
  if (!/^(?:\+91|91)?[6-9][0-9]{9}$/.test(phone)) throw new CommerceError("Enter a valid Indian mobile number.");
  if (!/^[1-9][0-9]{5}$/.test(pin)) throw new CommerceError("Enter a six-digit Indian PIN code.");
  return { name: text(input.name, "recipient name", 100, 2), phone, line1: text(input.line1, "delivery address", 250, 5), line2: input.line2 ? text(input.line2, "address line 2", 150) : "", city: text(input.city, "city", 80, 2), state: text(input.state, "state", 80, 2), pin };
}
export function httpsUrl(value: unknown, label: string) {
  if (value === undefined || value === "") return "";
  const result = text(value, label, 1500);
  try { const url = new URL(result); if (url.protocol !== "https:" || url.username || url.password) throw new Error(); } catch { throw new CommerceError(`${label} must be a valid HTTPS URL.`); }
  return result;
}
export function shipmentInput(value: unknown): Shipment {
  const input = object(value), courier = input.courier ? text(input.courier, "courier", 100) : "", awb = input.awb ? text(input.awb, "AWB", 100) : "";
  if (awb && !/^[A-Za-z0-9-]+$/.test(awb)) throw new CommerceError("AWB must contain letters, numbers or hyphens.");
  return { courier, awb, trackingUrl: httpsUrl(input.trackingUrl, "Tracking URL"), labelUrl: httpsUrl(input.labelUrl, "Courier label URL"), weightGrams: whole(input.weightGrams, "Parcel weight (grams)", 0, 100000), lengthCm: whole(input.lengthCm, "Length (cm)", 0, 300), widthCm: whole(input.widthCm, "Width (cm)", 0, 300), heightCm: whole(input.heightCm, "Height (cm)", 0, 300) };
}
export const fulfillmentTransitions: Record<FulfillmentStatus, readonly FulfillmentStatus[]> = {
  New: ["Confirmed", "Cancelled"], Confirmed: ["Packed", "Cancelled"], Packed: ["Ready to ship", "Cancelled"], "Ready to ship": ["Shipped", "Cancelled"], Shipped: ["Out for delivery", "Delivered", "Delivery failed"], "Out for delivery": ["Delivered", "Delivery failed"], "Delivery failed": ["Out for delivery", "Delivered"], Delivered: [], Cancelled: [],
};
export function validateTransition(before: FulfillmentStatus, after: unknown, shipment: Shipment) {
  if (after === before) return;
  if (!fulfillmentTransitions[before].includes(after as FulfillmentStatus)) throw new CommerceError(`Cannot change ${before} to ${String(after)}. Follow the fulfillment steps.`, 409);
  if (["Ready to ship", "Shipped"].includes(String(after)) && (!shipment.courier || !shipment.awb || !shipment.weightGrams || !shipment.lengthCm || !shipment.widthCm || !shipment.heightCm)) throw new CommerceError("Enter courier, AWB, weight and all parcel dimensions before marking ready to ship.");
}

export function canPrintDispatch(order: RetailOrder) {
  return ["Packed", "Ready to ship", "Shipped", "Out for delivery", "Delivery failed"].includes(order.status) && !!order.shipment.courier && !!order.shipment.awb && order.shipment.weightGrams > 0 && order.shipment.lengthCm > 0 && order.shipment.widthCm > 0 && order.shipment.heightCm > 0;
}
