export const kycStatuses = ["submitted", "changes_requested", "approved", "rejected"] as const;
export type KycStatus = typeof kycStatuses[number];
export const kycStatusLabels: Record<KycStatus, string> = {
  submitted: "Pending review", changes_requested: "Changes requested", approved: "Admin approved", rejected: "Rejected",
};
export const kycDocumentKinds = ["panProof", "bankProof"] as const;
export type KycDocumentKind = typeof kycDocumentKinds[number];
export const kycDocumentLabels: Record<KycDocumentKind, string> = { panProof: "PAN proof", bankProof: "Bank proof" };
export const maxKycFileBytes = 2 * 1024 * 1024;
export const kycConsentVersion = "seller-kyc-v1";

export class KycError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.name = "KycError"; this.status = status; }
}

export type KycDetails = {
  storeName: string; legalName: string; businessType: "individual" | "proprietorship";
  email: string; phone: string; address: string; city: string; state: string; postalCode: string;
  pan: string; bankName: string; accountHolder: string; accountNumber: string; ifsc: string;
  consentVersion: string; consentAt: string;
};
export type KycPublicDetails = Omit<KycDetails, "pan" | "accountNumber"> & { maskedPan: string; maskedAccountNumber: string };
export type KycDocument = { id: string; kind: KycDocumentKind; name: string; mime: string; size: number };
export type KycSummary = {
  id: string; version: number; status: KycStatus; submittedAt: string; updatedAt: string;
  storeName: string; legalName: string; email: string; maskedPan: string; maskedAccountNumber: string;
  bankName: string; providerStatus: "not_connected"; folderStatus: "synced" | "pending";
};
export type KycRecord = KycSummary & {
  details: KycPublicDetails; reviewNote: string; reviewedAt: string | null; documents: KycDocument[];
  history: { action: string; actorName: string; at: string; note: string }[];
};
export type KycList = { records: KycSummary[]; page: number; pages: number; total: number; counts: Record<KycStatus, number> };

export function publicKycDetails(details: KycDetails): KycPublicDetails {
  const { pan, accountNumber, ...safe } = details;
  return { ...safe, maskedPan: `${pan.slice(0, 2)}••••••${pan.slice(-2)}`, maskedAccountNumber: `•••• ${accountNumber.slice(-4)}` };
}

export function parseKycVersion(value: unknown) {
  if ((typeof value !== "string" && typeof value !== "number") || !/^\d{1,9}$/.test(String(value))) throw new KycError("Refresh the form and try again.");
  return Number(value);
}

export function validateKycDetails(input: Record<string, unknown>, email: string, existing?: KycDetails): KycDetails {
  const field = (name: string, label: string, min: number, max: number) => {
    const value = input[name];
    if (typeof value !== "string" || value.trim().length < min || value.trim().length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw new KycError(`Enter a valid ${label}.`);
    return value.trim();
  };
  const businessType = field("businessType", "seller type", 1, 30);
  if (businessType !== "individual" && businessType !== "proprietorship") throw new KycError("Choose Individual or Sole proprietor.");
  const panInput = field("pan", "PAN", 0, 10).toUpperCase();
  const pan = panInput || existing?.pan || "";
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) throw new KycError("Enter a valid 10-character PAN.");
  const accountInput = field("accountNumber", "bank account number", 0, 20);
  const accountNumber = accountInput || existing?.accountNumber || "";
  if (!/^\d{6,20}$/.test(accountNumber)) throw new KycError("Enter a bank account number of 6–20 digits.");
  if (accountInput && accountInput !== field("confirmAccountNumber", "account confirmation", 6, 20)) throw new KycError("Bank account numbers do not match.");
  const ifsc = field("ifsc", "IFSC", 11, 11).toUpperCase();
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) throw new KycError("Enter a valid 11-character IFSC.");
  const phone = field("phone", "phone number", 8, 16);
  if (!/^\+?[1-9]\d{7,14}$/.test(phone)) throw new KycError("Enter a phone number using digits and an optional country prefix.");
  const postalCode = field("postalCode", "PIN code", 6, 6);
  if (!/^[1-9]\d{5}$/.test(postalCode)) throw new KycError("Enter a valid 6-digit Indian PIN code.");
  if (input.consent !== "accepted") throw new KycError("Confirm consent before submitting your KYC.");
  return {
    storeName: field("storeName", "store name", 2, 100), legalName: field("legalName", "legal name", 2, 100), businessType,
    email, phone, address: field("address", "address", 10, 300), city: field("city", "city", 2, 80), state: field("state", "state", 2, 80), postalCode,
    pan, bankName: field("bankName", "bank name", 2, 100), accountHolder: field("accountHolder", "account holder name", 2, 100), accountNumber, ifsc,
    consentVersion: kycConsentVersion, consentAt: new Date().toISOString(),
  };
}

export function validateKycImage(bytes: Uint8Array, declaredType: string) {
  if (!bytes.length || bytes.length > maxKycFileBytes) throw new KycError("Each proof must be a JPG or PNG image up to 2 MB.");
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value) &&
    String.fromCharCode(...bytes.slice(12, 16)) === "IHDR" && bytes.length >= 45;
  const jpeg = bytes.length >= 12 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && bytes.at(-2) === 255 && bytes.at(-1) === 217;
  const mime = png ? "image/png" : jpeg ? "image/jpeg" : "";
  if (!mime || declaredType !== mime) throw new KycError("Upload an actual JPG or PNG image; renamed files are not accepted.");
  if (png) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16), height = view.getUint32(20);
    if (!width || !height || width * height > 40_000_000) throw new KycError("Use a smaller proof image.");
  }
  return mime;
}

export function validateKycReview(status: KycStatus, input: Record<string, unknown>) {
  const action = input.action;
  if (!["approve", "request_changes", "reject"].includes(String(action))) throw new KycError("Choose a valid review action.");
  const next: KycStatus = action === "approve" ? "approved" : action === "request_changes" ? "changes_requested" : "rejected";
  if (next === status || action === "approve" && status !== "submitted") throw new KycError("This submission is not awaiting that review. Refresh and try again.", 409);
  if (typeof input.note !== "string" || input.note.trim().length > 1000 || next !== "approved" && input.note.trim().length < 10) throw new KycError("Give a reason of 10–1000 characters for corrections or rejection.");
  return { status: next, action: String(action), note: input.note.trim() };
}
