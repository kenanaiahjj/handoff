"use client";

import { useState } from "react";

const buttonClass =
  "flex h-11 w-full items-center justify-center rounded-[10px] px-4 text-[14px] font-medium transition-colors active:scale-[0.985] disabled:cursor-wait disabled:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/40";

export function PluginConnectButtons({ requestId }: { requestId: string }) {
  const [pending, setPending] = useState<"allow" | "deny" | null>(null);
  const [done, setDone] = useState<"allowed" | "denied" | null>(null);
  const [error, setError] = useState("");

  async function answer(allow: boolean) {
    setPending(allow ? "allow" : "deny");
    setError("");
    try {
      const response = await fetch("/api/figma-plugin/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId, allow }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? "That didn't work. Click Sign in in Figma again.");
      setDone(allow ? "allowed" : "denied");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That didn't work. Click Sign in in Figma again.");
    } finally {
      setPending(null);
    }
  }

  if (done) {
    return (
      <p className="rounded-[10px] border border-border bg-surface-inset px-3.5 py-3 text-[13px] leading-5 text-foreground" role="status">
        {done === "allowed" ? "Signed in. Go back to Figma. You can close this tab." : "Cancelled. The plugin wasn't signed in."}
      </p>
    );
  }

  return (
    <div className="space-y-2.5">
      <button className={buttonClass + " bg-primary text-primary-foreground hover:bg-primary-hover"} disabled={pending !== null} onClick={() => answer(true)} type="button">
        {pending === "allow" ? "Signing in…" : "Allow"}
      </button>
      <button className={buttonClass + " border border-border bg-surface-inset text-foreground hover:bg-surface-raised"} disabled={pending !== null} onClick={() => answer(false)} type="button">
        Cancel
      </button>
      {error ? (
        <p className="rounded-[10px] border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-[13px] leading-5 text-foreground" role="alert">{error}</p>
      ) : null}
    </div>
  );
}
