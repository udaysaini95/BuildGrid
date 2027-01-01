"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Loader2, Mail } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { ApiClientError } from "@/lib/api";

interface NotificationPreferencesResponse {
  preferences: {
    newAssessmentEmails: boolean;
    emailSuppressed: boolean;
    suppressionReason: string | null;
    updatedAt: string;
  };
}

export function EmailPreferencesCard() {
  const { user, isLoading: authLoading, apiFetch } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [newAssessmentEmails, setNewAssessmentEmails] = useState(true);
  const [emailSuppressed, setEmailSuppressed] = useState(false);
  const [suppressionReason, setSuppressionReason] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading || !user) return;
    let active = true;

    void (async () => {
      try {
        const res = await apiFetch<NotificationPreferencesResponse>(
          "/api/notifications/preferences"
        );
        if (!active) return;
        setNewAssessmentEmails(res.preferences.newAssessmentEmails);
        setEmailSuppressed(res.preferences.emailSuppressed);
        setSuppressionReason(res.preferences.suppressionReason);
      } catch (err) {
        if (!active) return;
        setErrorMsg(
          err instanceof ApiClientError ? err.message : "Could not load email preferences"
        );
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [authLoading, user, apiFetch]);

  const handleToggle = async () => {
    if (loading || saving) return;
    const nextValue = !newAssessmentEmails;
    setSaving(true);
    setErrorMsg(null);
    setNewAssessmentEmails(nextValue);

    try {
      const res = await apiFetch<NotificationPreferencesResponse>(
        "/api/notifications/preferences",
        {
          method: "PATCH",
          body: JSON.stringify({ newAssessmentEmails: nextValue }),
        }
      );
      setNewAssessmentEmails(res.preferences.newAssessmentEmails);
      setEmailSuppressed(res.preferences.emailSuppressed);
      setSuppressionReason(res.preferences.suppressionReason);
    } catch (err) {
      setNewAssessmentEmails(!nextValue);
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Failed to update email preference"
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-6 border-t border-zinc-800/80 pt-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Mail className="h-4 w-4 text-emerald-400" />
          <h3 className="text-sm font-semibold text-zinc-100">Email Preferences</h3>
        </div>
        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-500" />}
      </div>

      <div className="mt-3 flex items-start justify-between gap-4 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3.5">
        <div>
          <div className="flex items-center gap-2">
            <p className="text-xs font-medium text-zinc-200">New Assessment Alerts</p>
            {!loading && (
              <span
                className={`text-[11px] font-medium ${
                  newAssessmentEmails ? "text-emerald-400" : "text-zinc-500"
                }`}
              >
                {newAssessmentEmails ? "On" : "Off"}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            Receive an email whenever an admin publishes a new repository challenge.
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={newAssessmentEmails}
          aria-label="Toggle new assessment email alerts"
          disabled={loading}
          onClick={() => void handleToggle()}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border p-0.5 transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50 ${
            newAssessmentEmails
              ? "border-emerald-500/40 bg-emerald-500"
              : "border-zinc-700 bg-zinc-800"
          }`}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
              newAssessmentEmails
                ? "translate-x-5 bg-zinc-950"
                : "translate-x-0.5 bg-zinc-300"
            }`}
          />
        </button>
      </div>

      {emailSuppressed && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span>
            Deliveries to your address are currently paused due to{" "}
            <code className="font-mono">{suppressionReason ?? "BOUNCE"}</code>.
          </span>
        </div>
      )}

      {errorMsg && <p className="mt-2.5 text-xs text-rose-400">{errorMsg}</p>}

      <p className="mt-2.5 text-[11px] text-zinc-500">
        Welcome emails on account creation are transactional and sent automatically.
      </p>
    </div>
  );
}
