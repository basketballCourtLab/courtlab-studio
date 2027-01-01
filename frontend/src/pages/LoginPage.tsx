import React from "react";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { LoginCard } from "../components/LoginCard";
import { useT } from "../i18n";
import type { User } from "../types/api";

export interface LoginPageProps {
  onLoggedIn: (user: User) => void;
}

/** Not routed: `/login` renders `GamePage` with the login dialog open. Kept for standalone use of the login card. */
export const LoginPage: React.FC<LoginPageProps> = ({ onLoggedIn }) => {
  const t = useT();
  return (
    <main className="flex min-h-screen items-center justify-center bg-ground px-4 py-10">
      <Card width="100%" maxWidth={420} padding={6}>
        <Heading level={1} className="mb-4">
          {t.auth.title}
        </Heading>
        <LoginCard onLoggedIn={onLoggedIn} />
      </Card>
    </main>
  );
};
