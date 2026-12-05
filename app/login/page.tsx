"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";
import { useState } from "react";

export default function LoginPage() {
  const searchParams = useSearchParams();
  const resetOk = searchParams.get("reset") === "1";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await signIn("credentials", {
      email,
      password,
      callbackUrl: "/",
    });
  }

  return (
    <main className="sp-login">
      <header className="sp-module-title">
        <p className="sp-login-brand sp-module-description">Success Plus</p>
        <h1>Sign in</h1>
      </header>

      {resetOk ? (
        <div role="status" className="sp-login-notice">Your password was reset. Sign in with your new password.</div>
      ) : null}

      <form onSubmit={handleSubmit} className="sp-login-form">
        <label htmlFor="sign-in-email">
          Email
          <input
            id="sign-in-email"
            name="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
          />
        </label>
        <div>
          <label htmlFor="sign-in-password">Password</label>
          <div className="sp-login-password">
            <input
              id="sign-in-password"
              name="password"
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? "Hide" : "Show"}
            </button>
          </div>
        </div>
        <button type="submit" className="site-action">Sign in</button>
        <p className="sp-login-reset">
          <Link href="/forgot-password">Forgot password? Reset with security question</Link>
        </p>
      </form>
    </main>
  );
}
