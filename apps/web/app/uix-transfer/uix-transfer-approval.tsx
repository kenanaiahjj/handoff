"use client";

import { useState } from "react";
import { UixTransferProgress } from "./uix-transfer-progress";

type Handoff = { id: string; name: string; suggestedVersion: string };
type Project = { id: string; name: string; handoffs: Handoff[] };
type Workspace = { id: string; name: string; projects: Project[] };

export function UixTransferApproval({
  requestId,
  code,
  sourceProjectName,
  screenCount,
  fileName,
  sizeBytes,
  targets,
  preferred,
}: {
  requestId: string;
  code: string;
  sourceProjectName: string;
  screenCount: number;
  fileName: string;
  sizeBytes: number;
  targets: Workspace[];
  preferred: { workspaceId: string | null; projectId: string | null; handoffId: string | null };
}) {
  const preferredExists = targets.some((workspace) => workspace.id === preferred.workspaceId && workspace.projects.some((project) => project.id === preferred.projectId && project.handoffs.some((handoff) => handoff.id === preferred.handoffId)));
  const [workspaceId, setWorkspaceId] = useState(preferredExists ? preferred.workspaceId! : targets[0]?.id || "");
  const activeWorkspace = targets.find((workspace) => workspace.id === workspaceId);
  const [projectId, setProjectId] = useState(preferredExists ? preferred.projectId! : activeWorkspace?.projects[0]?.id || "");
  const activeProject = activeWorkspace?.projects.find((project) => project.id === projectId);
  const [mode, setMode] = useState<"new" | "existing">(preferredExists ? "existing" : "new");
  const preferredHandoff = activeProject?.handoffs.find((handoff) => handoff.id === preferred.handoffId);
  const [handoffId, setHandoffId] = useState(preferredHandoff?.id || activeProject?.handoffs[0]?.id || "");
  const [handoffName, setHandoffName] = useState(`UIX — ${sourceProjectName}`.slice(0, 100));
  const [versionLabel, setVersionLabel] = useState(preferredHandoff?.suggestedVersion || "1.0");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [finished, setFinished] = useState(false);
  const [approved, setApproved] = useState(false);
  const projectHandoffs = activeProject?.handoffs || [];
  const canContinueUixHandoff = preferredExists && workspaceId === preferred.workspaceId && projectId === preferred.projectId;

  function changeWorkspace(nextId: string) {
    const project = targets.find((workspace) => workspace.id === nextId)?.projects[0];
    setWorkspaceId(nextId);
    setProjectId(project?.id || "");
    setHandoffId(project?.handoffs[0]?.id || "");
    setMode("new");
    setVersionLabel("1.0");
  }

  function changeProject(nextId: string) {
    const project = activeWorkspace?.projects.find((candidate) => candidate.id === nextId);
    setProjectId(nextId);
    setHandoffId(project?.handoffs[0]?.id || "");
    setMode("new");
    setVersionLabel("1.0");
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !workspaceId || !projectId) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/uix-transfers/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId,
          workspaceId,
          projectId,
          handoffId: mode === "existing" ? handoffId : null,
          handoffName: mode === "new" ? handoffName : null,
          versionLabel,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The transfer could not be approved.");
      setApproved(true);
      setFinished(true);
      setMessage("Approved. Waiting for UIX to upload the screens…");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The transfer could not be approved.");
    } finally {
      setBusy(false);
    }
  }

  async function decline() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/uix-transfers/deny", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The transfer could not be declined.");
      setFinished(true);
      setMessage("Transfer declined. Return to UIX.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The transfer could not be declined.");
    } finally {
      setBusy(false);
    }
  }

  if (!targets.length) return <p className="text-center text-[13px] leading-6 text-foreground-muted">Create a project in a workspace where you have owner or designer access, then send the screens again.</p>;
  const selectedHandoff = projectHandoffs.find((handoff) => handoff.id === handoffId);

  return (
    <div>
      <div className="mb-5 rounded-[12px] border border-border bg-surface px-4 py-3.5">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[12px] text-foreground-muted">Transfer code</span>
          <code aria-label={`Transfer code ${code}`} className="font-mono text-[14px] font-semibold tracking-[0.12em] text-foreground">{code}</code>
        </div>
        <div className="mt-3 flex items-start justify-between gap-4 border-t border-border pt-3 text-[12px] leading-5">
          <span className="text-foreground-muted">UIX project</span><b className="text-right font-medium text-foreground">{sourceProjectName}</b>
        </div>
        <div className="mt-1 flex items-start justify-between gap-4 text-[12px] leading-5">
          <span className="text-foreground-muted">Screens</span><span className="text-right text-foreground">{screenCount}</span>
        </div>
        <div className="mt-1 flex items-start justify-between gap-4 text-[12px] leading-5">
          <span className="text-foreground-muted">Package</span><span className="max-w-[65%] truncate text-right text-foreground">{fileName} · {formatBytes(sizeBytes)}</span>
        </div>
      </div>

      {finished ? (
        <div>
          <p className="rounded-[10px] border border-border bg-surface px-3.5 py-3 text-[13px] leading-5 text-foreground" role="status">
            {message || "Transfer declined. Return to UIX when you're ready."}
          </p>
          {approved ? <UixTransferProgress requestId={requestId} /> : null}
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <label className="block text-[12px] font-medium text-foreground">
            Workspace
            <select className="mt-1.5 h-10 w-full rounded-[9px] border border-border bg-background px-3 text-[13px]" value={workspaceId} onChange={(event) => changeWorkspace(event.target.value)}>
              {targets.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
            </select>
          </label>
          <label className="block text-[12px] font-medium text-foreground">
            Project
            <select className="mt-1.5 h-10 w-full rounded-[9px] border border-border bg-background px-3 text-[13px]" value={projectId} onChange={(event) => changeProject(event.target.value)}>
              {(activeWorkspace?.projects || []).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
          </label>
          <label className="block text-[12px] font-medium text-foreground">
            Handoff
            <select className="mt-1.5 h-10 w-full rounded-[9px] border border-border bg-background px-3 text-[13px]" value={mode} onChange={(event) => { const nextMode = event.target.value as "new" | "existing"; setMode(nextMode); if (nextMode === "existing" && selectedHandoff) setVersionLabel(selectedHandoff.suggestedVersion); else if (nextMode === "new") setVersionLabel("1.0"); }}>
              <option value="new">Create a separate UIX Handoff</option>
              {canContinueUixHandoff ? <option value="existing">Continue this UIX Handoff</option> : null}
            </select>
          </label>
          {mode === "existing" ? (
            <p className="-mt-2 text-[11px] leading-5 text-foreground-subtle">Continue “{selectedHandoff?.name || "UIX Handoff"}”. Other Handoffs stay separate.</p>
          ) : (
            <label className="block text-[12px] font-medium text-foreground">
              New Handoff name
              <input className="mt-1.5 h-10 w-full rounded-[9px] border border-border bg-background px-3 text-[13px]" maxLength={100} required value={handoffName} onChange={(event) => setHandoffName(event.target.value)} />
            </label>
          )}
          <label className="block text-[12px] font-medium text-foreground">
            Version
            <input className="mt-1.5 h-10 w-full rounded-[9px] border border-border bg-background px-3 text-[13px]" maxLength={80} required value={versionLabel} onChange={(event) => setVersionLabel(event.target.value)} />
          </label>
          {message ? <p className="text-[12px] leading-5 text-danger" role="alert">{message}</p> : null}
          <div className="flex items-center justify-between gap-3 pt-1">
            <button className="rounded-[9px] px-3 py-2 text-[13px] font-medium text-foreground-muted hover:bg-surface disabled:opacity-50" disabled={busy} onClick={decline} type="button">Decline</button>
            <button className="rounded-[9px] bg-primary px-4 py-2.5 text-[13px] font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50" disabled={busy || !workspaceId || !projectId || (mode === "existing" && !handoffId)} type="submit">
              {busy ? "Approving…" : "Approve and send"}
            </button>
          </div>
          <p className="text-center text-[11px] leading-5 text-foreground-subtle">Only approve this transfer if you just sent these screens from UIX. The transfer link expires in 15 minutes.</p>
        </form>
      )}
    </div>
  );
}

function formatBytes(value: number) {
  if (value < 1_000_000) return `${Math.max(1, Math.round(value / 1000))} KB`;
  return `${(value / 1_000_000).toFixed(1)} MB`;
}
