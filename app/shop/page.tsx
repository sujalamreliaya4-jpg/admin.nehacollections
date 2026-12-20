import type { Metadata } from "next";
import { getSession } from "../../lib/auth";
import Shop from "./shop";
export const dynamic = "force-dynamic";
export const metadata: Metadata = {title: "Shop | Neha Collection"};
export default async function ShopPage() { const session = await getSession(); return <Shop signedIn={!!session} customerName={session?.user.name ?? ""} />; }
