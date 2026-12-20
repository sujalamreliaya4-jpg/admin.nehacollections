import { KycError, kycDocumentKinds, kycStatuses, maxKycFileBytes } from "./seller-kyc.ts";
import type { KycStatus } from "./seller-kyc.ts";
import type { KycActor, KycFiles, SellerKycStore } from "./seller-kyc-store.ts";

export function createKycHandlers(store: () => SellerKycStore, session: (request: Request) => Promise<KycActor | null>, origin: string | string[]) {
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
  async function actor(request: Request, admin: boolean, write = false) {
    const current = await session(request);
    if (!current) throw new KycError("Sign in to continue.", 401);
    if (admin && current.role !== "admin") throw new KycError("Administrator access is required.", 403);
    if (write && (!(Array.isArray(origin) ? origin : [origin]).includes(request.headers.get("origin") ?? "") || request.headers.get("sec-fetch-site") === "cross-site")) throw new KycError("This request must come from the application.", 403);
    return current;
  }
  async function boundedBody(request: Request, limit: number) {
    if (Number(request.headers.get("content-length")) > limit) throw new KycError("The submission is too large.", 413);
    const reader = request.body?.getReader();
    if (!reader) throw new KycError("A request body is required.");
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > limit) { await reader.cancel(); throw new KycError("The submission is too large.", 413); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const result = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
    return result;
  }
  async function respond(operation: () => Promise<unknown>) {
    try {
      const result = await operation();
      return result instanceof Response ? result : Response.json(result, { headers });
    } catch (error) {
      if (error instanceof KycError) return Response.json({ error: error.message }, { status: error.status, headers });
      // Never log request bodies, bank details or document contents.
      console.error("Seller KYC request failed", error instanceof Error ? error.name : "Unknown error");
      return Response.json({ error: "Seller KYC is temporarily unavailable. Please try again or contact the workspace owner." }, { status: 503, headers });
    }
  }
  return {
    own: (request: Request) => respond(async () => { const current = await actor(request, false); return store().own(current); }),
    submit: (request: Request) => respond(async () => {
      const current = await actor(request, false, true);
      const bytes = await boundedBody(request, maxKycFileBytes * 2 + 64 * 1024);
      let form: FormData;
      try { form = await new Response(bytes, { headers: { "Content-Type": request.headers.get("content-type") ?? "" } }).formData(); }
      catch { throw new KycError("Submit the KYC form with JPG or PNG proofs."); }
      const input: Record<string, unknown> = {};
      const files: KycFiles = {};
      for (const [key, value] of form.entries()) {
        if (key in input || key in files) throw new KycError("The form contains duplicate fields.");
        if (kycDocumentKinds.includes(key as typeof kycDocumentKinds[number])) {
          if (typeof value === "string") throw new KycError("Upload an image for each proof.");
          if (!value.size) continue;
          if (value.size > maxKycFileBytes) throw new KycError("Each proof must be up to 2 MB.", 413);
          files[key as typeof kycDocumentKinds[number]] = { bytes: new Uint8Array(await value.arrayBuffer()), mime: value.type };
        } else {
          if (typeof value !== "string") throw new KycError("Unexpected file field.");
          input[key] = value;
        }
      }
      return store().submit(current, input, files);
    }),
    list: (request: Request) => respond(async () => {
      await actor(request, true);
      const url = new URL(request.url);
      const status = url.searchParams.get("status") || "all";
      const page = url.searchParams.get("page") || "1";
      if (status !== "all" && !kycStatuses.includes(status as KycStatus) || !/^[1-9]\d{0,5}$/.test(page)) throw new KycError("Choose a valid status and page.");
      return store().list(Number(page), status as KycStatus | "all");
    }),
    detail: (request: Request, id: string) => respond(async () => { await actor(request, true); return store().get(id); }),
    review: (request: Request, id: string) => respond(async () => {
      const current = await actor(request, true, true);
      const bytes = await boundedBody(request, 8192);
      let input: unknown;
      try { input = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new KycError("Invalid review request."); }
      if (!input || typeof input !== "object" || Array.isArray(input)) throw new KycError("Invalid review request.");
      return store().review(current, id, input as Record<string, unknown>);
    }),
    document: (request: Request, sellerId: string | null, id: string) => respond(async () => {
      const current = await actor(request, sellerId !== null);
      const file = await store().document(current, sellerId, id);
      return new Response(new Uint8Array(file.bytes), { headers: {
        ...headers, "Content-Type": file.mime, "Content-Length": String(file.bytes.length),
        "Content-Disposition": `attachment; filename="${file.name}"`, "Content-Security-Policy": "sandbox; default-src 'none'", "Cross-Origin-Resource-Policy": "same-origin",
      } });
    }),
  };
}
