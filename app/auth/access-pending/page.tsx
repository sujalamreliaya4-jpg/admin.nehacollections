import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "../../../lib/auth";
import PendingAccess from "./pending-access";

export const metadata: Metadata = { title: "Awaiting Approval | Neha Admin" };
export const dynamic = "force-dynamic";

export default async function PendingPage() {
  const session = await getSession();
  if (!session) redirect("/auth/sign-in-simple/");
  if (session.user.role === "admin") redirect("/");
  return <PendingAccess email={session.user.email} />;
}
