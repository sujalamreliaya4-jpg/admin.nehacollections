import { boundedBytes } from "./commerce-http.ts";
import { CommerceError } from "./commerce.ts";
import { normalizeProductImage, productImageLimit } from "./product-images.ts";
import { CatalogError } from "./catalog.ts";
import type { CatalogStore } from "./catalog-store.ts";
import { productImportByteLimit } from "./product-import.ts";

export function createCatalogHandlers(store: () => CatalogStore, session: (request: Request) => Promise<{ id: string; role: string } | null>, origins: string[]) {
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  async function actor(request: Request, write = false) {
    const user = await session(request);
    if (!user) throw new CatalogError("Sign in to continue.", 401);
    if (user.role !== "admin") throw new CatalogError("Administrator access is required.", 403);
    if (write && (!origins.includes(request.headers.get("origin") ?? "") || request.headers.get("sec-fetch-site") === "cross-site")) throw new CatalogError("This request must come from the application.", 403);
    return user;
  }
  async function body(request: Request) {
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") throw new CatalogError("Send product details as JSON.", 415);
    if (Number(request.headers.get("content-length")) > productImportByteLimit) throw new CatalogError("The request must be no larger than 1 MB.", 413);
    const reader = request.body?.getReader();
    if (!reader) throw new CatalogError("A request body is required.");
    let text = "", size = 0;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > productImportByteLimit) { await reader.cancel(); throw new CatalogError("The request must be no larger than 1 MB.", 413); }
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    } catch (error) {
      if (error instanceof CatalogError) throw error;
      throw new CatalogError("Send valid UTF-8 JSON.");
    } finally { reader.releaseLock(); }
    try { return JSON.parse(text) as unknown; } catch { throw new CatalogError("Send valid JSON."); }
  }
  async function respond(operation: () => Promise<unknown>, status = 200) {
    try { const result=await operation(); return result instanceof Response ? result : Response.json(result, { status, headers }); }
    catch (error) {
      if (error instanceof CatalogError) return Response.json({ error: error.message }, { status: error.status, headers });
      console.error("Catalogue request failed", error instanceof Error ? error.name : "Unknown error");
      return Response.json({ error: "The catalogue is temporarily unavailable. Try again or contact the workspace owner." }, { status: 503, headers });
    }
  }
  return {
    uploadImage: (request: Request) => respond(async()=>{
      await actor(request,true);
      let bytes: Uint8Array;
      try { bytes=await boundedBytes(request,productImageLimit); } catch(error) { if(error instanceof CommerceError) throw new CatalogError(error.message,error.status); throw error; }
      return store().addImage(await normalizeProductImage(bytes,request.headers.get("content-type")?.split(";")[0]??""));
    },201),
    image: (request: Request,id: string) => respond(async()=>{
      const user=await session(request), data=await store().image(id,user?.role==="admin");
      return new Response(new Uint8Array(Buffer.from(data,"base64")),{headers:{...headers,"Content-Type":"image/webp","Content-Security-Policy":"default-src 'none'; sandbox"}});
    }),
    list: (request: Request) => respond(async () => { await actor(request); return store().snapshot(); }),
    collections: (request: Request) => respond(async () => { await actor(request); return { collections: await store().collections() }; }),
    createCollection: (request: Request) => respond(async () => {
      const user = await actor(request, true);
      await store().saveCollection(await body(request), user.id);
      return { collections: await store().collections() };
    }, 201),
    updateCollection: (request: Request) => respond(async () => {
      const user = await actor(request, true), input = await body(request);
      await store().saveCollection(input, user.id, input && typeof input === "object" && "id" in input && typeof input.id === "string" ? input.id : "");
      return { collections: await store().collections() };
    }),
    categories: (request: Request) => respond(async () => { await actor(request); return { categories: await store().categories() }; }),
    create: (request: Request) => respond(async () => { const user = await actor(request, true); await store().create([await body(request)], user.id); return store().snapshot(); }, 201),
    update: (request: Request, id: string) => respond(async () => { const user = await actor(request, true); await store().update(id, await body(request), user.id); return store().snapshot(); }),
    import: (request: Request) => respond(async () => {
      const user = await actor(request, true);
      const input = await body(request);
      await store().create(input && typeof input === "object" && "products" in input ? input.products : undefined, user.id);
      return store().snapshot();
    }, 201),
    addCategory: (request: Request) => respond(async () => {
      await actor(request, true);
      const input = await body(request);
      await store().addCategory(input && typeof input === "object" && "name" in input ? input.name : undefined, input && typeof input === "object" && "seo" in input ? input.seo : undefined);
      return store().snapshot();
    }, 201),
    updateCategorySeo: (request: Request) => respond(async () => {
      await actor(request, true);
      await store().updateCategorySeo(await body(request));
      return store().snapshot();
    }),
  };
}
