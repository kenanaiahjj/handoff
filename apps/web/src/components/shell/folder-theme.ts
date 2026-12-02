/** Folder colours for projects: frosted-glass tints picked from the folder menu, used in the sidebar and on the folder card. */
export const folderThemes = ["glass", "frost", "sky", "blue", "indigo", "violet", "rose", "coral", "amber", "mint", "graphite"] as const;
export type FolderTheme = (typeof folderThemes)[number];

/** The name shown in the colour picker. */
export const folderThemeLabel: Record<FolderTheme, string> = {
  glass: "Sea glass",
  frost: "Frost",
  sky: "Sky",
  blue: "Blue",
  indigo: "Indigo",
  violet: "Violet",
  rose: "Rose",
  coral: "Coral",
  amber: "Amber",
  mint: "Mint",
  graphite: "Graphite",
};

/** The small sidebar folder colour for each theme. */
export const folderSwatch: Record<FolderTheme, string> = {
  glass: "#7fa8a0",
  frost: "#c3cfdc",
  sky: "#5ac8fa",
  blue: "#3f7cf5",
  indigo: "#5f63f2",
  violet: "#8b7cf6",
  rose: "#f0679a",
  coral: "#ef5a3c",
  amber: "#f2b53d",
  mint: "#4cc38a",
  graphite: "#8a8f98",
};

/** Colours a project gets before anyone picks one (the original set, so existing folders keep their look). */
const defaultThemes: FolderTheme[] = ["glass", "blue", "violet", "amber", "graphite", "coral", "mint"];

function hashOf(id: string) {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) | 0;
  return Math.abs(hash);
}

export function isFolderTheme(value: unknown): value is FolderTheme {
  return typeof value === "string" && (folderThemes as readonly string[]).includes(value);
}

/** The project's chosen colour, or its default one. */
export function folderThemeFor(id: string, chosen?: string | null): FolderTheme {
  if (isFolderTheme(chosen)) return chosen;
  return defaultThemes[hashOf(id) % defaultThemes.length];
}

export type FolderVariant = "docs" | "cards" | "closed";

/** What's inside the folder stays the same when its colour changes: papers, design-system cards, or nothing (a closed folder). */
export function folderVariantFor(id: string): FolderVariant {
  const theme = folderThemeFor(id);
  if (theme === "blue") return "cards";
  if (theme === "graphite") return "closed";
  return "docs";
}
