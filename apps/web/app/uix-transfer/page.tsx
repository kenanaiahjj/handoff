import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AuthShell } from "../(auth)/auth-shell";
import { getSessionForHeaders } from "@/src/server/auth-session";
import { getDatabase } from "@/src/server/db";
import { listCaptureTargets } from "@/src/server/services/figma-plugin";
import { getUixTransfer } from "@/src/server/services/uix-transfers";
import { UixTransferApproval } from "./uix-transfer-approval";
import { UixTransferProgress } from "./uix-transfer-progress";

export const instant = false;

type PageProps = { searchParams: Promise<{ request?: string | string[] }> };

export default async function UixTransferPage({ searchParams }: PageProps) {
  const raw = (await searchParams).request;
  const requestId = Array.isArray(raw) ? raw[0] : raw;
  const expired = <AuthShell title="This UIX transfer link has expired" subtitle="Return to UIX and send the screens again."><span /></AuthShell>;
  if (!requestId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) return expired;

  const session = await getSessionForHeaders(await headers());
  if (!session) redirect(`/sign-in?redirectTo=${encodeURIComponent(`/uix-transfer?request=${requestId}`)}`);

  const transfer = await getUixTransfer(requestId);
  if (!transfer || (transfer.status !== "complete" && transfer.expiresAt <= new Date().toISOString())) return expired;
  if (transfer.status === "denied") return <AuthShell title="Transfer declined" subtitle="Return to UIX to try again when you're ready."><span /></AuthShell>;
  if (transfer.status === "authorizing") return <AuthShell title="Approving transfer" subtitle="The UIX screens are being prepared. Return to UIX in a moment."><span /></AuthShell>;
  if (transfer.status === "approved") return <AuthShell title="Transfer approved" subtitle="Keep this page open while UIX uploads the screens."><UixTransferProgress requestId={transfer.id} /></AuthShell>;
  if (transfer.status === "complete") {
    const handoffPath = transfer.projectId && transfer.resultHandoffId && transfer.resultVersionId
      ? `/projects/${encodeURIComponent(transfer.projectId)}/handoffs/${encodeURIComponent(transfer.resultHandoffId)}?versionId=${encodeURIComponent(transfer.resultVersionId)}`
      : "/projects";
    return <AuthShell title="Screens sent" subtitle="The UIX screens are now in Asbir Handoff."><a className="inline-flex rounded-[9px] bg-primary px-4 py-2.5 text-[13px] font-medium text-primary-foreground hover:opacity-90" href={handoffPath}>Open {transfer.handoffName || "Handoff"}</a></AuthShell>;
  }

  const hasManagerRole = await getDatabase().prepare(
    "SELECT 1 FROM workspace_membership WHERE user_id = ? AND role IN ('owner', 'designer') LIMIT 1",
  ).get(session.user.id);
  if (!hasManagerRole) {
    return <AuthShell title="Owner or designer access required" subtitle={`${session.user.email} can't send screens to a Handoff. Ask a workspace owner to give you owner or designer access.`}><span /></AuthShell>;
  }

  const targets = await listCaptureTargets(session.user.id);
  return (
    <AuthShell title="Send screens from UIX?" subtitle={`Approve this transfer from ${transfer.sourceProjectName} to Asbir Handoff.`} wide>
      <UixTransferApproval
        requestId={transfer.id}
        code={transfer.code}
        sourceProjectName={transfer.sourceProjectName}
        screenCount={transfer.screenCount}
        fileName={transfer.fileName}
        sizeBytes={transfer.sizeBytes}
        targets={targets}
        preferred={{
          workspaceId: transfer.preferredWorkspaceId,
          projectId: transfer.preferredProjectId,
          handoffId: transfer.preferredHandoffId,
        }}
      />
    </AuthShell>
  );
}
