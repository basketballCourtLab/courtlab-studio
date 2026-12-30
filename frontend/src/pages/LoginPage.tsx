import React from "react";
import { LoginCard } from "../components/LoginCard";
import type { User } from "../types/api";

export interface LoginPageProps {
  onLoggedIn: (user: User) => void;
}

/** Not routed: `/login` renders `PublicLandingPage`. Kept for standalone use of the login card. */
export const LoginPage: React.FC<LoginPageProps> = ({ onLoggedIn }) => (
  <main className="flex min-h-screen items-center justify-center bg-ground px-4 py-10">
    <section
      aria-labelledby="login-title"
      className="w-full max-w-md rounded border border-rule bg-surface p-4 sm:p-5"
    >
      <LoginCard onLoggedIn={onLoggedIn} />
    </section>
  </main>
);
