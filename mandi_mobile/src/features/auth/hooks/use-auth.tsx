import { createContext, useContext, useEffect, useMemo, useState, type PropsWithChildren } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { DeviceEventEmitter } from "react-native";

import { restoreSession, signInWithPassword, signOutFromMandi } from "../api/session";
import type { AuthContextValue, AuthSession } from "../types";

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<AuthSession | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    void restoreSession().catch(() => null).then((value) => {
      if (!mounted) return;
      setSession(value);
      setIsLoading(false);
    });
    const subscription = DeviceEventEmitter.addListener("mandi-session-expired", () => {
      queryClient.clear();
      setSession(null);
    });
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, [queryClient]);

  const value = useMemo<AuthContextValue>(() => ({
    session,
    isLoading,
    async signIn(email, password) {
      const next = await signInWithPassword(email, password);
      setSession(next);
    },
    async signOut() {
      try {
        await signOutFromMandi();
      } finally {
        queryClient.clear();
        setSession(null);
      }
    },
  }), [isLoading, session]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider.");
  return value;
}
