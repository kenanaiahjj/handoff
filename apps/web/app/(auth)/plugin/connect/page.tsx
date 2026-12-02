import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionForHeaders } from "@/src/server/auth-session";
import { getDatabase } from "@/src/server/db";
import { getConnectRequest } from "@/src/server/repositories/figma-plugin-connections";
import { AuthShell } from "../../auth-shell";
import { PluginConnectButtons } from "./plugin-connect-buttons";

export const instant = false;

type PluginConnectPageProps = { searchParams: Promise<{ request?: string | string[] }> };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The Figma plugin opened this page to sign in. Allow hands the plugin a sign-in that works as you. */
export default async function PluginConnectPage({ searchParams }: PluginConnectPageProps) {
  const raw = (await searchParams).request;
  const requestId = Array.isArray(raw) ? raw[0] : raw;
  const expired = (
    <AuthShell title="This sign-in link has expired" subtitle="Go back to Figma and click Sign in again.">
      <span />
    </AuthShell>
  );
  if (!requestId || !uuidPattern.test(requestId)) return expired;

  const session = await getSessionForHeaders(await headers());
  if (!session) redirect(`/sign-in?redirectTo=${encodeURIComponent(`/plugin/connect?request=${requestId}`)}`);

  const connectRequest = await getConnectRequest(requestId);
  if (!connectRequest || connectRequest.status === "expired" || connectRequest.status === "claimed") return expired;
  if (connectRequest.status === "approved") {
    return <AuthShell title="You're signed in" subtitle="Go back to Figma. The plugin is ready to capture."><span /></AuthShell>;
  }
  if (connectRequest.status === "denied") {
    return <AuthShell title="Sign-in cancelled" subtitle="The plugin wasn't signed in. Click Sign in in Figma to try again."><span /></AuthShell>;
  }

  const canCapture = await getDatabase()
    .prepare("SELECT 1 FROM workspace_membership WHERE user_id = ? AND role IN ('owner', 'designer') LIMIT 1")
    .get(session.user.id);
  if (!canCapture) {
    return (
      <AuthShell title="Only owners and designers can capture" subtitle={`${session.user.email} can't send captures from Figma. Ask a workspace owner to make you a designer.`}>
        <span />
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Sign in to the Figma plugin?"
      subtitle={`Asbir Handoff Capture will send captures as you (${session.user.email}) to the projects you can edit.`}
      footnote={<>Only allow this if you just clicked Sign in in Figma. You can sign it out any time from Integrations → Figma.</>}
    >
      <p className="text-[13px] text-foreground-muted">Check that the plugin shows this code:</p>
      <p className="mb-5 mt-2 rounded-[10px] border border-border bg-surface-inset px-4 py-3 text-center font-mono text-[22px] font-semibold tracking-[0.18em] text-foreground">{connectRequest.code}</p>
      <PluginConnectButtons requestId={connectRequest.id} />
    </AuthShell>
  );
}
