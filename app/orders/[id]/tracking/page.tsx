import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getSession } from "../../../../lib/auth";
import { CommerceError } from "../../../../lib/commerce";
import { commerceStore } from "../../../../lib/commerce-runtime";
import { RetailStore } from "../../../../lib/retail-store";
import OrderTracking from "../../../order-tracking";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Order tracking | Neha Collection", robots: { index: false, follow: false } };

export default async function TrackingPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) redirect("/auth/sign-in-simple?next=shop");
  const { id } = await params, admin = session.user.role === "admin";
  const order = await new RetailStore(commerceStore().db).order(id, admin ? undefined : session.user.id).catch(error => {
    if (error instanceof CommerceError && [400,404].includes(error.status)) notFound();
    throw error;
  });
  return <OrderTracking order={order} admin={admin}/>;
}
