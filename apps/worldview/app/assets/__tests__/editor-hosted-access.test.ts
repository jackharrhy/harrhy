import { expect, it, vi } from "vitest";
import {
  listHostedAccess,
  removeHostedAccess,
  setHostedAccessRole,
} from "../editor-hosted-access.ts";

it("lists signed-in users and writes editor or viewer access through Cap'n Web RPC", async () => {
  const calls: string[] = [];
  const rpc = {
    listProjectAccess: vi.fn(async (projectId: string) => {
      calls.push(`listProjectAccess:${projectId}`);
      return [
        {
          id: "owner-1",
          username: "owner",
          displayName: "Owner",
          role: "owner" as const,
        },
        {
          id: "user-2",
          username: "mapper",
          displayName: "Mapper",
          role: null,
        },
      ];
    }),
    setProjectMemberRole: vi.fn(
      async (projectId: string, userId: string, role: "editor" | "viewer") => {
        calls.push(`setProjectMemberRole:${projectId}:${userId}:${role}`);
      },
    ),
    removeProjectMember: vi.fn(async (projectId: string, userId: string) => {
      calls.push(`removeProjectMember:${projectId}:${userId}`);
    }),
  };

  expect(await listHostedAccess("project-1", rpc)).toHaveLength(2);
  await setHostedAccessRole("project-1", "user-2", "viewer", rpc);
  await removeHostedAccess("project-1", "user-2", rpc);
  expect(calls).toEqual([
    "listProjectAccess:project-1",
    "setProjectMemberRole:project-1:user-2:viewer",
    "removeProjectMember:project-1:user-2",
  ]);
});

it("surfaces service access denials without treating them as success", async () => {
  const rpc = {
    listProjectAccess: vi.fn(async () => {
      throw new Error("Project owner access required");
    }),
  };
  await expect(listHostedAccess("project-1", rpc)).rejects.toThrow(
    "Project owner access required",
  );
});
