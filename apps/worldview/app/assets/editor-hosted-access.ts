import {
  SetProjectMemberRoleRequestSchema,
  type HostedProject,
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

const projectChangeEvent = "tea-maps-hosted-access-project-change";
type AccessWindow = Window & { teaMapsHostedAccessProject?: string | null };

export function currentHostedAccessProject(): string | null {
  return (window as AccessWindow).teaMapsHostedAccessProject ?? null;
}

export function onHostedAccessProjectChange(
  listener: () => void,
  signal: AbortSignal,
): void {
  window.addEventListener(projectChangeEvent, listener, { signal });
}

export function initHostedAccess() {
  return {
    setProject(next: HostedProject | null) {
      (window as AccessWindow).teaMapsHostedAccessProject =
        next?.role === "owner" ? next.id : null;
      window.dispatchEvent(new Event(projectChangeEvent));
    },
  };
}
