# Compare image metadata layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Before and After image metadata easier to scan while preserving exact design and raster dimensions.

**Architecture:** Update only the header inside `PreviewPanel` in `VersionCompare.tsx`. Keep the version label and primary design dimensions in one compact row; render the differing raster dimensions below in smaller, muted text. Preserve the existing `PreviewPanel` API, image rendering, zoom state, and highlight behavior.

**Tech Stack:** React, TypeScript, Tailwind utility classes, existing Asbir Handoff design tokens.

## Global Constraints

- Preserve every captured pixel and exact dimension value.
- Show raster dimensions only when they differ from design dimensions.
- Use the existing dark palette and typography hierarchy; do not add cards, badges, or decorative borders.
- Keep comparison behavior and the `PreviewPanel` interface unchanged.
- Review the result at desktop and narrow widths, as stated in the approved spec.

---

### Task 1: Refine the comparison image header

**Files:**
- Modify: `apps/web/src/components/canvas/VersionCompare.tsx:711-751`

**Interfaces:**
- Consumes: the existing `PreviewPanel` props, `formatPrecisePixelValue`, and `rasterSizeDiffers` calculation.
- Produces: the same `PreviewPanel` interface and the same exact dimension content with a clearer visual hierarchy.

- [x] **Step 1: Update only the metadata header markup**

Keep the label left and the primary dimensions right when the pane has room. Allow the header content to wrap when the pane narrows. Make the primary measurement 12px mono, and keep the raster measurement at the existing 10px secondary size. Shorten the secondary label to `Raster`.

```tsx
      <div className="mb-2 flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <span className="shrink-0 pt-0.5 text-[12px] font-medium leading-4 text-foreground-muted">{label}</span>
        {preview ? (
          <span className="ml-auto flex min-w-0 flex-col items-end font-mono tabular-nums">
            <span className="text-[12px] leading-4 text-foreground-muted">
              {formatPrecisePixelValue(preview.sourceWidth)} × {formatPrecisePixelValue(preview.sourceHeight)} {preview.dimensionsSource === "design" ? "design px" : "image px"}
            </span>
            {preview.dimensionsSource === "design" && rasterSizeDiffers ? (
              <span className="text-[10px] leading-4 text-foreground-subtle">
                Raster {preview.width} × {preview.height} px
              </span>
            ) : null}
          </span>
        ) : null}
      </div>
```

- [x] **Step 2: Run the focused linter**

Run from `apps/web`:

```bash
../../node_modules/.bin/eslint src/components/canvas/VersionCompare.tsx
```

Expected: ESLint exits with status 0 and reports no findings.

- [ ] **Step 3: Review the comparison header at desktop and narrow widths**

The wide local preview was reviewed: `Before` and `After` align with their panes, the design dimensions are readable, the raster line is secondary, and the Highlights control remains unobstructed. The available browser controls did not expose viewport resizing, so the narrow-width visual review remains unverified. The header uses `flex-wrap` and `min-w-0`; this structural check does not replace the visual review.
