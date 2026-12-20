"use client";

import { useState } from "react";
import { Clock3 } from "lucide-react";
import { authClient } from "../../../lib/auth-client";

export default function PendingAccess({ email }: { email: string }) {
  const [error, setError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  async function signOut() {
    setSigningOut(true);
    setError("");
    try {
      const { error } = await authClient.signOut();
      if (error) throw error;
      window.location.replace("/auth/sign-in-simple/");
    } catch {
      setError("Unable to sign out. Check your connection and try again.");
      setSigningOut(false);
    }
  }
  return <main className="auth-page"><section className="auth-card" aria-labelledby="pending-heading">
    <div className="auth-status-icon"><Clock3 size={25} aria-hidden="true" /></div>
    <h1 id="pending-heading">Awaiting approval</h1>
    <p className="auth-description">Your account for <strong>{email}</strong> is ready. Ask your workspace owner to approve admin access.</p>
    {error && <p className="auth-error" role="alert">{error}</p>}
    <div className="auth-status-actions">
      <button className="button primary" onClick={() => window.location.reload()}>Check access</button>
      <button className="button" onClick={signOut} disabled={signingOut}>{signingOut ? "Signing out…" : "Sign out"}</button>
    </div>
  </section></main>;
}
