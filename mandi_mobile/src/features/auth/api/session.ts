import { apiClient, clearApiToken, readApiToken, saveApiToken } from "@/lib/api-client";
import type { AuthSession, MandiUser } from "../types";

type SessionResponse = { user: MandiUser; permissions: string[] };

export async function signInWithPassword(email: string, password: string): Promise<AuthSession> {
  const { data } = await apiClient.post<AuthSession>("/auth/login/", { email, password });
  await saveApiToken(data.token);
  return data;
}

export async function restoreSession(): Promise<AuthSession | null> {
  const token = await readApiToken();
  if (!token) return null;
  try {
    const { data } = await apiClient.get<SessionResponse>("/auth/me/");
    return { token, ...data };
  } catch {
    await clearApiToken();
    return null;
  }
}

export async function signOutFromMandi(): Promise<void> {
  try {
    await apiClient.post("/auth/logout/");
  } catch {
    // Always end the local session even if the server cannot be reached.
  } finally {
    await clearApiToken();
  }
}
