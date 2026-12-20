import { randomUUID } from "node:crypto";
import { CommerceError, object } from "./commerce.ts";
import type { CommerceActor } from "./commerce.ts";
import { boundedBytes } from "./commerce-http.ts";
import { dispatchLabels } from "./retail-label.ts";
import type { RetailStore } from "./retail-store.ts";
const headers = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"};
export function createRetailHandlers(options: {store: () => RetailStore; session: (request: Request) => Promise<(CommerceActor & {emailVerified?: boolean}) | null>; origins: string[]}) {
  async function body(request: Request) {
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json") throw new CommerceError("Send JSON details.", 415);
    const raw = await boundedBytes(request, 65536);
    try { return object(JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(raw))); } catch { throw new CommerceError("Send a valid JSON object."); }
  }
  async function respond(action: () => Promise<unknown>) {
    try { const result = await action(); return result instanceof Response ? result : Response.json(result, {headers}); }
    catch (error) { if (error instanceof CommerceError) return Response.json({error: error.message}, {status: error.status, headers}); console.error("Retail request failed", error instanceof Error ? error.name : "Unknown error"); return Response.json({error: "Physical store unavailable. Check backend setup and try again."}, {status: 503, headers}); }
  }
  function run(request: Request, path: string[], admin: boolean) { return respond(async () => {
    const route = path.join("/"), store = options.store();
    if (!admin && request.method === "GET" && route === "catalogue") {
      const {configured, flatPaise, freeAbovePaise} = await store.shipping();
      return {products: await store.products(), shipping: {configured, flatPaise, freeAbovePaise}};
    }
    if (!admin && request.method === "GET" && path.length === 2 && path[0] === "catalogue") return {product: await store.product(path[1])};
    const actor = await options.session(request);
    if (!actor) throw new CommerceError("Sign in to continue.", 401);
    if (admin && actor.role !== "admin") throw new CommerceError("Administrator access is required.", 403);
    if (request.method !== "GET" && (!options.origins.includes(request.headers.get("origin") ?? "") || request.headers.get("sec-fetch-site") === "cross-site")) throw new CommerceError("This request must come from the application.", 403);
    if (request.method === "GET") {
      if (route === "orders") return {orders: await store.orders(admin ? undefined : actor.id)};
      if (path.length === 2 && path[0] === "orders") return {order: await store.order(path[1], admin ? undefined : actor.id)};
      if (admin && route === "shipping") return store.shipping();
      if (!admin && route === "cart") return store.cart(actor.id);
      if (admin && route === "labels") {
        const ids = new URL(request.url).searchParams.getAll("id");
        if (!ids.length || ids.length > 50 || new Set(ids).size !== ids.length) throw new CommerceError("Select 1–50 different orders.");
        const orders = (await store.orders()).filter(order => ids.includes(order.id));
        if (orders.length !== ids.length) throw new CommerceError("A selected order was not found.", 404);
        const nonce = randomUUID();
        return new Response(dispatchLabels(orders, await store.shipping(), nonce), {headers: {...headers, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`}});
      }
    }
    if (request.method === "PUT" && !admin && route === "cart") return store.saveCart(actor.id, await body(request));
    if (request.method === "POST" && route === "orders") return {order: await store.createOrder(await body(request), actor, admin)};
    if (request.method === "PATCH" && admin && route === "shipping") return store.saveShipping(await body(request), actor);
    if (request.method === "PATCH" && admin && path.length === 2 && path[0] === "orders") return {order: await store.updateOrder(path[1], await body(request), actor)};
    throw new CommerceError("Endpoint not found.", 404);
  }); }
  return {admin: (request: Request, path: string[]) => run(request, path, true), customer: (request: Request, path: string[]) => run(request, path, false)};
}
