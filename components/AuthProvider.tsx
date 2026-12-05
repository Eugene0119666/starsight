"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { clearAssetClientState, setAssetClientUser } from "@/lib/asset-store";
import type { AuthUser, CreditSummary } from "@/lib/auth/types";
import { clearWorkspaceClientState, loadWorkspaceForUser } from "@/lib/store";

interface AuthContextValue {
  user: AuthUser;
  credits: CreditSummary;
  refreshCredits: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  user,
  initialCredits,
  children,
}: {
  user: AuthUser;
  initialCredits: CreditSummary;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [credits, setCredits] = useState<CreditSummary>(initialCredits);

  useEffect(() => {
    setCredits(initialCredits);
  }, [initialCredits]);

  useEffect(() => {
    setAssetClientUser(user.id);
    void loadWorkspaceForUser(user.id);
  }, [user.id]);

  const refreshCredits = useCallback(async () => {
    try {
      const r = await fetch("/api/auth/me", { cache: "no-store" });
      if (r.status === 401 || r.status === 403) {
        clearWorkspaceClientState();
        clearAssetClientState();
        router.replace("/login");
        return;
      }
      if (r.ok) {
        const data = (await r.json()) as { credits?: CreditSummary };
        if (data.credits) setCredits(data.credits);
      }
    } catch {
      /* ignore transient errors */
    }
  }, [router]);

  const signOut = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      clearWorkspaceClientState();
      clearAssetClientState();
      window.location.href = "/login";
    }
  }, []);

  return <AuthContext.Provider value={{ user, credits, refreshCredits, signOut }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
