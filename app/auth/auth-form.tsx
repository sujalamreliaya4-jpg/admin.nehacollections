"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { AlertCircle, Eye, EyeOff, LoaderCircle, ShieldCheck } from "lucide-react";

export default function AuthForm({ mode, storefront = false }: { mode: "sign-in" | "sign-up"; storefront?: boolean }) {
  const createAccount = mode === "sign-up";
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const fields = new FormData(event.currentTarget);
    if (createAccount && fields.get("password") !== fields.get("confirmPassword")) {
      setError("Passwords do not match.");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const response = await fetch(`/api/auth/${mode}/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: String(fields.get("email") ?? "").trim(),
          password: String(fields.get("password") ?? ""),
          rememberMe: fields.get("rememberMe") === "on",
          ...(createAccount ? { name: String(fields.get("name") ?? "").trim() } : {}),
        }),
      });
      if (!response.ok) {
        setError(response.status === 429
          ? "Too many attempts. Please wait a minute and try again."
          : !createAccount && response.status === 401
            ? "Email or password is incorrect."
            : createAccount && [400,409,422].includes(response.status)
              ? "Could not create your account. Check your details or try signing in."
              : "This service is temporarily unavailable. Please try again.");
        return;
      }
      window.location.replace(storefront ? "/shop" : createAccount ? "/auth/access-pending/" : "/");
    } catch {
      setError("Unable to connect. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="auth-heading">
        <a className="auth-brand" href="/" aria-label="Neha Admin home">
          <img src="/neha-logo.png" alt="Neha Collection" width="50" height="50" />
        </a>
        <h1 id="auth-heading">{createAccount ? "Sign Up" : "Welcome back!"}</h1>
        <p className="auth-description">{createAccount ? storefront ? "Create your Neha Collection customer account" : "Create your Neha Admin account" : "Please enter your credentials to sign in!"}</p>
        <form onSubmit={submit} aria-busy={submitting}>
          {createAccount && <div className="auth-field">
            <label htmlFor="auth-name">User name</label>
            <input id="auth-name" name="name" autoComplete="nickname" placeholder="User Name" minLength={2} maxLength={100} required disabled={submitting} />
          </div>}
          <div className="auth-field">
            <label htmlFor="sign-in-email">Email</label>
            <input id="sign-in-email" name="email" type="email" autoComplete="username" placeholder="Email" maxLength={254} required disabled={submitting} aria-describedby={error ? "sign-in-error" : undefined} />
          </div>
          <div className="auth-field">
            <label htmlFor="sign-in-password">Password</label>
            <div className="auth-password">
              <input id="sign-in-password" name="password" type={showPassword ? "text" : "password"} autoComplete={createAccount ? "new-password" : "current-password"} placeholder="Password" minLength={createAccount ? 12 : undefined} maxLength={128} required disabled={submitting} aria-describedby={error ? "sign-in-error" : createAccount ? "password-guidance" : undefined} />
              <button type="button" className="auth-password-toggle" aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}>
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            {createAccount && <small id="password-guidance" className="muted caption">Use at least 12 characters.</small>}
          </div>
          {createAccount && <div className="auth-field">
            <label htmlFor="auth-confirm-password">Confirm Password</label>
            <div className="auth-password">
              <input id="auth-confirm-password" name="confirmPassword" type={showConfirmation ? "text" : "password"} autoComplete="new-password" placeholder="Confirm Password" minLength={12} maxLength={128} required disabled={submitting} aria-describedby={error ? "sign-in-error" : undefined} />
              <button type="button" className="auth-password-toggle" aria-label={showConfirmation ? "Hide confirm password" : "Show confirm password"} aria-pressed={showConfirmation} onClick={() => setShowConfirmation(!showConfirmation)}>
                {showConfirmation ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>}
          {!createAccount && <label className="auth-remember">
            <input type="checkbox" name="rememberMe" disabled={submitting} />
            <span>Remember me for 7 days</span>
          </label>}
          {error && <p id="sign-in-error" className="auth-error" role="alert"><AlertCircle size={17} aria-hidden="true" /><span>{error}</span></p>}
          <button className="button primary auth-submit" type="submit" disabled={submitting}>
            {submitting && <LoaderCircle size={17} className="auth-spinner" aria-hidden="true" />}
            {submitting ? createAccount ? "Creating account…" : "Signing in…" : createAccount ? "Sign Up" : "Sign In"}
          </button>
        </form>
        <p className="auth-switch">{createAccount ? "Already have an account? " : "Don't have an account yet? "}<a href={(createAccount ? "/auth/sign-in-simple/" : "/auth/sign-up-simple/") + (storefront ? "?next=shop" : "")}>{createAccount ? "Sign in" : "Create account"}</a></p>
        <div className="auth-divider"><span>Neha Admin</span></div>
        <p className="auth-access-note"><ShieldCheck size={16} aria-hidden="true" />{storefront ? "Your customer account keeps your cart and orders private" : createAccount ? "Admin access requires owner approval" : "Authorized administrators only"}</p>
      </section>
    </main>
  );
}
