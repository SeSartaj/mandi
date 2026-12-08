import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api, errorMessage } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Security = {
  mfa_enabled: boolean;
  sessions: {
    id: number;
    device: string;
    created_at: string;
    expires_at: string;
    current: boolean;
  }[];
};
type Enrollment = { secret?: string; uri?: string; recovery_codes?: string[] };

export default function SecurityPage({ onComplete }: { onComplete?: () => void }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [enrollment, setEnrollment] = useState<Enrollment>({});
  const status = useQuery({
    queryKey: ["security"],
    queryFn: async () => (await api.get<Security>("/auth/security/")).data,
  });
  const action = useMutation({
    mutationFn: async (values: { action: string; session_id?: number }) =>
      (await api.post<Enrollment>("/auth/security/", { ...values, password, otp })).data,
    onSuccess: (data) => {
      if (data) setEnrollment(data);
      client.invalidateQueries({ queryKey: ["security"] });
      setOtp("");
    },
  });
  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 p-6">
      <h1 className="text-2xl font-semibold">{t("Account security")}</h1>
      <p>{t("Use an authenticator app and keep recovery codes in a safe place.")}</p>
      {status.error && <p role="alert">{errorMessage(status.error)}</p>}
      <form
        className="space-y-4 rounded-lg border p-4"
        onSubmit={(event) => {
          event.preventDefault();
          action.mutate({ action: enrollment.secret ? "confirm" : "enroll" });
        }}
      >
        <p>
          {t(
            status.data?.mfa_enabled
              ? "Two-factor authentication is enabled."
              : "Two-factor authentication is not enabled.",
          )}
        </p>
        {!status.data?.mfa_enabled && (
          <>
            <label className="block space-y-1">
              <span>{t("Current password")}</span>
              <Input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </label>
            {enrollment.secret && (
              <>
                <p>{t("Add this setup key to your authenticator app.")}</p>
                <code dir="ltr" className="block break-all select-all">
                  {enrollment.secret}
                </code>
                <label className="block space-y-1">
                  <span>{t("Authentication code")}</span>
                  <Input
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    required
                  />
                </label>
              </>
            )}
            <Button type="submit" disabled={action.isPending}>
              {t(enrollment.secret ? "Confirm setup" : "Set up two-factor authentication")}
            </Button>
          </>
        )}
      </form>
      {enrollment.recovery_codes && (
        <section className="space-y-3 rounded-lg border p-4">
          <h2 className="font-semibold">
            {t("Save your recovery codes now. Each code works once.")}
          </h2>
          <pre dir="ltr" className="select-all">
            {enrollment.recovery_codes.join("\n")}
          </pre>
          <Button
            onClick={() => {
              setEnrollment({});
              setPassword("");
              if (onComplete) onComplete();
            }}
          >
            {t("I have saved my recovery codes")}
          </Button>
        </section>
      )}
      {action.error && (
        <p role="alert" className="text-destructive">
          {errorMessage(action.error)}
        </p>
      )}
      <h2 className="text-lg font-semibold">{t("Active sessions")}</h2>
      {status.data?.sessions.map((row) => (
        <div key={row.id} className="flex items-center justify-between gap-4 rounded-lg border p-3">
          <div>
            <p>
              {row.device || t("Browser or device")} {row.current && `(${t("Current session")})`}
            </p>
            <p className="text-sm">
              {t("Expires")}: {new Date(row.expires_at).toLocaleString()}
            </p>
          </div>
          {!row.current && (
            <Button
              variant="outline"
              disabled={action.isPending}
              onClick={() => action.mutate({ action: "revoke", session_id: row.id })}
            >
              {t("Revoke")}
            </Button>
          )}
        </div>
      ))}
    </main>
  );
}
