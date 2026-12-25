"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "@/context/AuthContext";

export default function AuthCallbackPage() {
  const router = useRouter();
  const { refreshSession } = useAuth();

  useEffect(() => {
    void (async () => {
      const token = await refreshSession();
      router.replace(token ? "/assessments" : "/login?error=session_exchange_failed");
    })();
  }, [refreshSession, router]);

  return (
    <div className="flex min-h-[calc(100vh-3.5rem)] flex-col items-center justify-center gap-3 text-sm text-zinc-400">
      <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
      <p>Completing secure Google sign-in...</p>
    </div>
  );
}
