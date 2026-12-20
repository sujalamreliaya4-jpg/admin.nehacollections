import { redirect } from "next/navigation";
import { getSession } from "../lib/auth";
import NehaAdmin from "./admin-workspace";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const session = await getSession();
  if (!session) redirect("/auth/sign-in-simple/");
  if (session.user.role !== "admin") redirect("/auth/access-pending/");
  return <NehaAdmin user={{ name: session.user.name, email: session.user.email }} />;
}
