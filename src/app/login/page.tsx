import { Suspense } from "react";

import { LoginForm } from "./login-form";

export const metadata = { title: "Owner sign-in" };

export default function LoginPage() {
  return (
    <main className="relative flex min-h-svh items-center justify-center overflow-hidden px-4">
      {/* Soft gradient wash across the upper part of the screen (indigo, lavender, magenta, sherbet stops) */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[55vh] opacity-60 blur-3xl [background:radial-gradient(40%_60%_at_15%_20%,#a8a0ff_0%,transparent_70%),radial-gradient(35%_55%_at_55%_10%,#f9b4f0_0%,transparent_70%),radial-gradient(35%_50%_at_85%_25%,#ffd6a0_0%,transparent_70%),radial-gradient(45%_60%_at_40%_45%,#7b6bff_0%,transparent_75%)]"
      />
      <Suspense fallback={null}>
        <LoginForm />
      </Suspense>
    </main>
  );
}
