"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, LogIn } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiClientError, apiRequest } from "@/lib/api-client";

/** Only same-site relative paths are accepted as a return target (no open redirect). */
function safeNext(value: string | null) {
  return value && /^\/(?!\/)[\w\-/[\]?=&%.]*$/.test(value) ? value : "/";
}

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      await apiRequest("/api/auth/login", { method: "POST", json: { password } });
      router.replace(safeNext(params.get("next")));
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Sign-in failed");
      setPending(false);
    }
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>Owner sign-in</CardTitle>
        <CardDescription>Visitors can browse the demo read-only. Sign in to add data, run AI, enrichment and CRM sync.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoFocus
            />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <Button type="submit" disabled={pending || !password}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <LogIn aria-hidden />} Sign in
          </Button>
          <Link href="/" className="text-center text-sm text-muted-foreground hover:text-foreground">
            Continue read-only
          </Link>
        </form>
      </CardContent>
    </Card>
  );
}
