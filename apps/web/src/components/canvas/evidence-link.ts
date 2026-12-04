type EvidenceLinkTarget = {
  versionId: string;
  frameId: string;
  sourceNodeId: string | null;
};

/** `slugFor` turns the version id into its readable slug (`2.0.5`); without it the id is used. */
export function evidenceCanvasHref(versionHrefPrefix: string, evidence: EvidenceLinkTarget, slugFor: (versionId: string) => string = (id) => id) {
  const query = new URLSearchParams({ v: slugFor(evidence.versionId) });
  const hash = new URLSearchParams({ screen: evidence.frameId });
  if (evidence.sourceNodeId) hash.set("element", evidence.sourceNodeId);
  return `${versionHrefPrefix}?${query.toString()}#${hash.toString()}`;
}
