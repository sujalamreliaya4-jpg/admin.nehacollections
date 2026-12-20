import { catalogHandlers } from "../../../../lib/catalog-runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = catalogHandlers.collections;
export const POST = catalogHandlers.createCollection;
export const PATCH = catalogHandlers.updateCollection;
