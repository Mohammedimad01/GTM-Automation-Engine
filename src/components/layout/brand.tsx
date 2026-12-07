import Link from "next/link";
import { Zap } from "lucide-react";

export function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
        <Zap className="size-4" aria-hidden />
      </span>
      <span className="flex flex-col leading-tight">
        <span className="text-sm font-semibold text-foreground">GTM Engine</span>
        <span className="text-[11px] text-muted-foreground">Revenue operations</span>
      </span>
    </Link>
  );
}
