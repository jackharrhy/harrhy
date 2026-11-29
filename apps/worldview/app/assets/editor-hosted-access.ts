import {
  SetProjectMemberRoleRequestSchema,
  type HostedProjectAccessUser,
} from "@harrhy/maps-protocol";
import { createWorldviewRpc, type WorldviewApi } from "./worldview-rpc.ts";

type AccessRole = "editor" | "viewer";

export async function listHostedAccess(
  projectId: string,
  rpc: Pick<WorldviewApi, "listProjectAccess"> = createWorldviewRpc(),
): Promise<readonly HostedProjectAccessUser[]> {
  return rpc.listProjectAccess(projectId);
}

export async function setHostedAccessRole(
  projectId: string,
  userId: string,
  role: AccessRole,
  rpc: Pick<WorldviewApi, "setProjectMemberRole"> = createWorldviewRpc(),
): Promise<void> {
  const parsed = SetProjectMemberRoleRequestSchema.parse({ role });
  await rpc.setProjectMemberRole(projectId, userId, parsed.role);
}

export async function removeHostedAccess(
  projectId: string,
  userId: string,
  rpc: Pick<WorldviewApi, "removeProjectMember"> = createWorldviewRpc(),
): Promise<void> {
  await rpc.removeProjectMember(projectId, userId);
}
