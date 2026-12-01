/**
 * Tool cursors for the canvas, drawn as SVG so they read on light and dark screens alike: a dark
 * outline under a white line. Each names its hotspot (the tip) and falls back to a crosshair.
 */
function svgCursor(paths: string, hotX: number, hotY: number, fallback = "crosshair") {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round">`
    + `<g stroke="#111" stroke-width="3.6">${paths}</g><g stroke="#fff" stroke-width="1.6">${paths}</g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hotX} ${hotY}, ${fallback}`;
}

/** An eyedropper, tip at the bottom left where the colour is picked. */
export const eyedropperCursor = svgCursor(
  '<path d="m13.8 6.4 3.8 3.8M15.9 4.3a2.4 2.4 0 0 1 3.4 3.4l-1.8 1.8-3.4-3.4 1.8-1.8ZM13.2 8.1l-8 8-.9 3.6 3.6-.9 8-8"/>',
  4, 20,
);

/** A pencil, tip at the bottom left where the line starts. */
export const pencilCursor = svgCursor(
  '<path d="M15.9 4.3a2.2 2.2 0 0 1 3.1 0l.7.7a2.2 2.2 0 0 1 0 3.1L8.3 19.5l-4.5.9.9-4.5L15.9 4.3Z"/><path d="m14 6.3 3.7 3.7"/>',
  4, 20,
);

/** A small sticky note with a plus, for placing a note; the hotspot is its top-left corner. */
export const noteCursor = svgCursor(
  '<path d="M4 4h12l4 4v12H4z"/><path d="M12 9v6M9 12h6"/>',
  4, 4,
  "cell",
);
