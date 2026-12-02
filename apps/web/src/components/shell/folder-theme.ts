/** Folder colours for projects: each project keeps one, picked from its id, in the sidebar and on its folder card. */
export const folderThemes = ["glass", "blue", "violet", "amber", "graphite", "coral", "mint"] as const;
export type FolderTheme = (typeof folderThemes)[number];

/** The small sidebar folder colour for each theme. */
export const folderSwatch: Record<FolderTheme, string> = {
  glass: "#7fa8a0",
  blue: "#3f7cf5",
  violet: "#8b7cf6",
  amber: "#f2b53d",
  graphite: "#8a8f98",
  coral: "#ef5a3c",
  mint: "#4cc38a",
};

export function folderThemeFor(id: string): FolderTheme {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) | 0;
  return folderThemes[Math.abs(hash) % folderThemes.length];
}
