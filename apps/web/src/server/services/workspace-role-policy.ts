export const workspaceRoles = [
  "owner",
  "designer",
  "reviewer",
  "developer",
  "qa",
] as const;

export function isWorkspaceRoleAllowed<Role extends string>(
  role: Role,
  allowedRoles: readonly Role[],
) {
  return allowedRoles.includes(role);
}
