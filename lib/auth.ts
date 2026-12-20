import "server-only";
import { headers } from "next/headers";
import { betterAuth } from "better-auth";
import { authOptions } from "./auth-config";

export const auth = betterAuth(authOptions);

export async function getSession() {
  return auth.api.getSession({ headers: await headers() });
}
