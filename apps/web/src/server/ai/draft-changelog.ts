import type { StoredSnapshot } from "../repositories/versions";
import { listHandoffComments, listHandoffCommentsPage } from "../repositories/comments";
import { evaluateLayoutRules } from "../services/layout-rules";
import { diffSnapshots } from "../services/diff";
import type { FrameMatch, NodeMatch } from "../services/diff";
import { generateChangelog } from "./openai-provider";
import type { EvidenceRef } from "./schema";

type VersionInput = {
  id: string;
  versionLabel: string;
  snapshot: StoredSnapshot;
};

export type DraftEvidence = EvidenceRef & { content: string };
type MotionChange = { screenId: string; added: string[]; removed: string[] };
type ChangelogDraftDependencies = {
  listComments?: typeof listHandoffComments;
  generateChangelog?: typeof generateChangelog;
};

function addEvidenceCoverageNote(summary: string, coverage: { provided: number; total: number }) {
  if (coverage.provided >= coverage.total) return summary;

  const note = `Evidence coverage: this draft uses ${coverage.provided} of ${coverage.total} available evidence items. Review the full comparison for changes this draft might omit.`;
  const summaryLimit = Math.max(0, 2_000 - note.length - 2);
  const clippedSummary = summary.length > summaryLimit
    ? `${summary.slice(0, Math.max(0, summaryLimit - 1)).trimEnd()}…`
    : summary;
  return `${clippedSummary}\n\n${note}`;
}

function clipped(value: unknown, maxLength = 600) {
  const serialized = typeof value === "string" ? value : JSON.stringify(value);
  const text = serialized ?? "Unavailable";
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

function frameName(snapshot: StoredSnapshot, frameId: string) {
  return snapshot.frames.find((frame) => frame.sourceFrameId === frameId)?.name ?? frameId;
}

async function listAllHandoffComments(input: Parameters<typeof listHandoffComments>[0]) {
  const pageSize = 100;
  const comments: Awaited<ReturnType<typeof listHandoffComments>> = [];
  let offset = 0;
  let total = 0;

  do {
    const page = (await listHandoffCommentsPage({ ...input, offset, limit: pageSize }));
    comments.push(...page.items);
    total = page.total;
    offset += page.items.length;
  } while (offset < total && offset > 0);

  return comments;
}

export async function collectChangelogEvidence(input: {
  workspaceId: string;
  handoffId: string;
  from: VersionInput;
  to: VersionInput;
  rules: Parameters<typeof evaluateLayoutRules>[1];
  frameMatches?: FrameMatch[];
  nodeMatches?: NodeMatch[];
  /** Motion clips added and removed per screen between the two versions (see motion-clips.ts). */
  motionChanges?: MotionChange[];
}, listComments = listAllHandoffComments) {
  const diff = diffSnapshots(
    { versionId: input.from.id, snapshot: input.from.snapshot },
    { versionId: input.to.id, snapshot: input.to.snapshot },
    { frameMatches: input.frameMatches, nodeMatches: input.nodeMatches },
  );
  const frameEvidence: DraftEvidence[] = [];
  const diffEvidence: DraftEvidence[] = [];
  const findingEvidence: DraftEvidence[] = [];
  const commentEvidence: DraftEvidence[] = [];

  for (const frame of diff.frames) {
    if (frame.status === "unchanged" || frame.status === "only-in-before-capture" || frame.status === "only-in-after-capture") continue;
    const versionId = frame.status === "removed" ? input.from.id : input.to.id;
    const id = `frame:${encodeURIComponent(frame.sourceFileId)}:${encodeURIComponent(frame.frameId)}`;
    const statusLabel = frameStatus(frame.status);
    frameEvidence.push({
      id,
      kind: "frame",
      label: `${statusLabel} · ${frame.name}`,
      details: `Frame ${frame.frameId} is ${statusLabel.toLowerCase()} between versions ${input.from.versionLabel} and ${input.to.versionLabel}.`,
      versionId,
      frameId: frame.frameId,
      sourceNodeId: null,
      path: null,
      content: `Frame status: ${statusLabel}. Name: ${frame.name}.`,
    });
  }

  for (const [index, change] of diff.changes.entries()) {
    if (change.path === "frame") continue;
    const id = `diff:${encodeURIComponent(change.sourceFileId)}:${encodeURIComponent(change.frameId)}:${encodeURIComponent(change.sourceNodeId ?? "frame")}:${encodeURIComponent(change.path)}`;
    diffEvidence.push({
      id,
      kind: "diff",
      label: `${frameName(input.to.snapshot, change.frameId)} · ${change.category} · ${change.path}`,
      details: `${change.category} change from ${clipped(change.before)} to ${clipped(change.after)}.`,
      versionId: input.to.id,
      frameId: change.frameId,
      sourceNodeId: change.sourceNodeId,
      path: change.path,
      content: `${index + 1}. ${change.category} ${change.path}: before=${clipped(change.before)}; after=${clipped(change.after)}; frame=${frameName(input.to.snapshot, change.frameId)}; node=${change.sourceNodeId ?? "frame"}.`,
    });
  }

  for (const change of input.motionChanges ?? []) {
    const name = frameName(input.to.snapshot, change.screenId);
    for (const [verb, titles] of [["added", change.added], ["removed", change.removed]] as const) {
      if (!titles.length) continue;
      const list = titles.map((title) => `“${clipped(title, 120)}”`).join(", ");
      frameEvidence.push({
        id: `motion:${encodeURIComponent(change.screenId)}:${verb}`,
        kind: "frame",
        label: `Motion ${verb} · ${name}`,
        details: `Motion ${verb} on ${name}: ${list}.`,
        versionId: input.to.id,
        frameId: change.screenId,
        sourceNodeId: null,
        path: null,
        content: `Motion clip${titles.length === 1 ? "" : "s"} ${verb} on screen ${name} (screen recordings or prototype links showing how it moves): ${list}.`,
      });
    }
  }

  const evaluated = evaluateLayoutRules(input.to.snapshot, input.rules);
  for (const finding of evaluated.findings) {
    findingEvidence.push({
      id: `finding:${finding.findingKey}`,
      kind: "finding",
      label: `${finding.frameName} · ${finding.ruleId}`,
      details: finding.summary,
      versionId: input.to.id,
      frameId: finding.frameId,
      sourceNodeId: finding.sourceNodeId,
      path: finding.path,
      content: `Layout finding: ${finding.summary} Actual=${clipped(finding.actual)} Expected=${clipped(finding.expected)}.`,
    });
  }

  const commentRows = await listComments({ workspaceId: input.workspaceId, versionId: input.to.id });
  for (const comment of commentRows) {
    commentEvidence.push({
      id: `comment:${comment.id}`,
      kind: "comment",
      label: `${frameName(input.to.snapshot, comment.frameId)} · team comment`,
      details: comment.body,
      versionId: input.to.id,
      frameId: comment.frameId,
      sourceNodeId: comment.sourceNodeId,
      path: null,
      content: `Team comment${comment.parentCommentId ? " reply" : ""} (${comment.resolvedAt ? "resolved" : "open"}): ${clipped(comment.body)}.`,
    });
  }

  const prioritizedEvidence = [
    ...diffEvidence.slice(0, 120),
    ...frameEvidence.slice(0, 40),
    ...findingEvidence.slice(0, 25),
    ...commentEvidence.slice(0, 15),
  ];
  const remainingEvidence = [
    ...diffEvidence.slice(120),
    ...frameEvidence.slice(40),
    ...findingEvidence.slice(25),
    ...commentEvidence.slice(15),
  ];
  return [...prioritizedEvidence, ...remainingEvidence];
}

type DraftInput = {
  workspaceId: string;
  handoffId: string;
  handoffName: string;
  from: VersionInput;
  to: VersionInput;
  rules: Parameters<typeof evaluateLayoutRules>[1];
  frameMatches?: FrameMatch[];
  nodeMatches?: NodeMatch[];
  motionChanges?: MotionChange[];
};

export type PreparedChangelogDraft = Awaited<ReturnType<typeof prepareChangelogDraft>>;

/** Collects evidence and builds the model input; shared by batch and streaming generation. */
export async function prepareChangelogDraft(input: DraftInput, listComments?: ChangelogDraftDependencies["listComments"]) {
  const evidence = await collectChangelogEvidence(input, listComments);
  const modelEvidence = evidence.slice(0, 200);
  const evidenceCoverage = { provided: modelEvidence.length, total: evidence.length };
  return {
    evidence,
    modelEvidence,
    evidenceCoverage,
    generationInput: {
      handoffName: input.handoffName,
      fromVersionLabel: input.from.versionLabel,
      toVersionLabel: input.to.versionLabel,
      evidenceCoverage,
      evidence: modelEvidence.map(({ id, kind, label, content }) => ({ id, kind, label, details: content })),
    },
  };
}

/** Rejects citations outside the supplied evidence and attaches the cited evidence records. */
export function finalizeChangelogDraft(
  prepared: PreparedChangelogDraft,
  generated: Awaited<ReturnType<typeof generateChangelog>>,
) {
  const evidenceIds = new Set(prepared.modelEvidence.map((item) => item.id));
  for (const statement of generated.content.statements) {
    if (statement.evidence.some((id) => !evidenceIds.has(id))) {
      throw new Error("The generated draft referenced evidence that was not part of this handoff.");
    }
  }

  const evidenceMap = new Map(prepared.evidence.map((item) => [item.id, item]));
  return {
    title: generated.content.title,
    summary: addEvidenceCoverageNote(generated.content.summary, prepared.evidenceCoverage),
    statements: generated.content.statements,
    evidence: generated.content.statements.flatMap((statement) => statement.evidence)
      .map((id) => evidenceMap.get(id)!)
      .filter((item, index, all) => all.findIndex((candidate) => candidate.id === item.id) === index)
      .map(({ content: _content, ...item }) => item),
    model: generated.model,
  };
}

export async function createEvidenceLinkedDraft(input: DraftInput, dependencies: ChangelogDraftDependencies = {}) {
  const prepared = await prepareChangelogDraft(input, dependencies.listComments);
  const generated = await (dependencies.generateChangelog ?? generateChangelog)(prepared.generationInput);
  return finalizeChangelogDraft(prepared, generated);
}

function frameStatus(status: "added" | "removed" | "changed") {
  if (status === "added") return "New";
  if (status === "removed") return "Removed";
  return "Changed";
}
