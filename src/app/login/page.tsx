import { Suspense } from "react";

import { LoginForm } from "./login-form";

export const metadata = { title: "Owner sign-in" };

export default function LoginPage() {
  return (
    <main className="flex min-h-svh items-center justify-center px-4">
      <Suspense fallback={null}>
        <LoginForm />
      </Suspense>
    </main>
  );
}
