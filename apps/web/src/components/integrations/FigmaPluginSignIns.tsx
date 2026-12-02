"use client";

import { useEffect, useState } from "react";
import { useConfirm } from "@/src/components/ConfirmDialog";
import { formatLastUsed } from "./McpClientList";

type Connection = { id: string; createdAt: string; lastUsedAt: string | null };

/** Copies of the Figma plugin you signed in to. Sign one out if it's on a computer you no longer use. */
export function FigmaPluginSignIns() {
  const { confirm, dialog } = useConfirm();
  const [connections, setConnections] = useState<Connection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/figma-plugin/connections", { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Could not load plugin sign-ins.");
        if (active) setConnections(payload.connections ?? []);
      })
      .catch((loadError: unknown) => { if (active) setError(loadError instanceof Error ? loadError.message : "Could not load plugin sign-ins."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function signOut(connection: Connection) {
    const confirmed = await confirm({
      title: "Sign out this plugin?",
      description: "It stops working on its next capture. To use it again, click Sign in in the plugin.",
      confirmLabel: "Sign out",
    });
    if (!confirmed) return;
    setError(null);
    setNotice(null);
    const previous = connections;
    setConnections((current) => current.filter((item) => item.id !== connection.id));
    try {
      const response = await fetch("/api/figma-plugin/connections", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: connection.id }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not sign out this plugin.");
      setNotice("Plugin signed out.");
    } catch (revokeError) {
      setConnections(previous);
      setError(revokeError instanceof Error ? revokeError.message : "Could not sign out this plugin.");
    }
  }

  return (
    <section aria-labelledby="figma-sign-ins-title" className="mt-8">
      <h2 className="text-[14px] font-semibold text-foreground" id="figma-sign-ins-title">Your plugin sign-ins</h2>
      <p className="mt-1 text-[12px] text-foreground-subtle">Each Figma app you signed the plugin in from. Sign out one you don’t recognise, or one on a computer you no longer use.</p>
      {loading ? <p className="mt-3 text-[12px] text-foreground-subtle" role="status">Loading plugin sign-ins…</p> : null}
      {!loading && !error && connections.length === 0 ? (
        <p className="mt-3 rounded-panel border border-dashed border-border px-4 py-6 text-center text-[12px] text-foreground-subtle">Not signed in anywhere yet. Click Sign in in the plugin and it shows up here.</p>
      ) : null}
      {connections.length ? (
        <ul className="mt-3 divide-y divide-border rounded-panel border border-border">
          {connections.map((connection) => (
            <li className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-3" key={connection.id}>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-foreground">Asbir Handoff Capture</span>
                <span className="block truncate text-[11px] text-foreground-subtle">
                  {formatLastUsed(connection.lastUsedAt)}
                  {" · "}Signed in {new Date(connection.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                </span>
              </span>
              <button className="min-h-8 rounded-control px-2.5 text-[12px] text-danger hover:bg-danger/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger" onClick={() => void signOut(connection)} type="button">
                Sign out
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="mt-3 rounded-control border border-warning/40 bg-warning/10 px-3 py-2.5 text-[12px] leading-5 text-warning" role="alert">{error}</p> : null}
      {notice ? <p className="mt-3 text-[12px] text-success" role="status">{notice}</p> : null}
      {dialog}
    </section>
  );
}
