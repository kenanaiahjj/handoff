"use client";

import { useEffect, useState } from "react";

export function UixTransferProgress({ requestId }: { requestId: string }) {
  const [message, setMessage] = useState("Approved. UIX is uploading the screens…");
  const [handoff, setHandoff] = useState<{ name: string | null; path: string } | null>(null);
  const [signInPath, setSignInPath] = useState("");

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;

    async function checkStatus() {
      try {
        const response = await fetch(`/api/uix-transfers/status?requestId=${encodeURIComponent(requestId)}`, { cache: "no-store" });
        if (response.status === 401) {
          if (active) {
            setMessage("Your Asbir Handoff session expired. Sign in again to check the transfer.");
            setSignInPath(`/sign-in?redirectTo=${encodeURIComponent(`/uix-transfer?request=${requestId}`)}`);
          }
          return;
        }
        if (response.status === 403 || response.status === 404 || (response.status >= 400 && response.status < 500)) {
          if (active) setMessage("Transfer status is unavailable. Check UIX for the final result.");
          return;
        }
        if (!response.ok && active) setMessage("Couldn't check the transfer just now. This page will keep checking.");
        if (response.ok) {
          const result = await response.json() as { status?: string; handoffName?: string | null; handoffPath?: string };
          if (!active) return;
          if (result.status === "complete" && result.handoffPath) {
            setHandoff({ name: result.handoffName || null, path: result.handoffPath });
            setMessage("Screens sent successfully.");
            return;
          }
          if (result.status === "expired") {
            setMessage("This transfer expired. Return to UIX and send the screens again.");
            return;
          }
          if (result.status === "denied") {
            setMessage("This transfer was declined.");
            return;
          }
        }
      } catch {
        // Keep the approved state visible while a temporary connection problem clears.
      }
      if (!active) return;
      attempts += 1;
      timer = setTimeout(checkStatus, Math.min(2000 + attempts * 250, 5000));
    }

    timer = setTimeout(checkStatus, 1500);
    return () => { active = false; clearTimeout(timer); };
  }, [requestId]);

  return (
    <div className="mt-3 rounded-[10px] border border-border bg-surface px-3.5 py-3 text-[13px] leading-5" aria-live="polite">
      <p className="text-foreground">{message}</p>
      {handoff ? <a className="mt-2 inline-flex font-medium text-primary underline-offset-4 hover:underline" href={handoff.path}>Open {handoff.name || "Handoff"}</a> : null}
      {signInPath ? <a className="mt-2 inline-flex font-medium text-primary underline-offset-4 hover:underline" href={signInPath}>Sign in again</a> : null}
    </div>
  );
}
