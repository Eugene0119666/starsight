"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { clearAssetClientState, setAssetClientUser } from "@/lib/asset-store";
import type { AuthUser, CreditSummary } from "@/lib/auth/types";
import { clearWorkspaceClientState, loadWorkspaceForUser } from "@/lib/store";

interface AuthContextValue {
  user: AuthUser;
  /** The planner's studio (business) name, set on /welcome after first sign-in. Null for admins. */
  studio: string | null;
  setStudio: (name: string) => void;
  credits: CreditSummary;
  refreshCredits: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  user,
  initialCredits,
  studio: initialStudio = null,
  loadWorkspace = true,
  children,
}: {
  user: AuthUser;
  initialCredits: CreditSummary;
  studio?: string | null;
  /** False for the admin console, which never opens a planner workspace. */
  loadWorkspace?: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [credits, setCredits] = useState<CreditSummary>(initialCredits);
  const [studio, setStudio] = useState<string | null>(initialStudio);

  useEffect(() => {
    setStudio(initialStudio);
  }, [initialStudio]);

  useEffect(() => {
    setCredits(initialCredits);
  }, [initialCredits]);

  useEffect(() => {
    if (!loadWorkspace) return;
    setAssetClientUser(user.id);
    void loadWorkspaceForUser(user.id);
  }, [user.id, loadWorkspace]);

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

  return <AuthContext.Provider value={{ user, studio, setStudio, credits, refreshCredits, signOut }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
