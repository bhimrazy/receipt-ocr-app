import { describe, expect, it } from "vitest";
import {
  canChangeMember,
  canManageWorkspace,
  RANK,
  roleLabel,
  rolesFor,
  toRole,
  type Role,
} from "@/components/members/roles";

describe("toRole", () => {
  it("keeps known roles", () => {
    expect(toRole("owner")).toBe("owner");
    expect(toRole("admin")).toBe("admin");
    expect(toRole("member")).toBe("member");
  });

  it("treats unknown or missing roles as the least-privileged one", () => {
    expect(toRole("owner,admin")).toBe("member");
    expect(toRole("superuser")).toBe("member");
    expect(toRole(null)).toBe("member");
  });

  it("ranks and labels roles", () => {
    expect(RANK.owner > RANK.admin && RANK.admin > RANK.member).toBe(true);
    expect(roleLabel("admin")).toBe("Manager");
  });
});

describe("what each role may do", () => {
  const all: Role[] = ["owner", "admin", "member"];

  it("lets owners and managers manage the workspace", () => {
    expect(all.filter(canManageWorkspace)).toEqual(["owner", "admin"]);
  });

  it("offers Owner only to an owner", () => {
    expect(rolesFor("owner").map((r) => r.value)).toEqual(["member", "admin", "owner"]);
    expect(rolesFor("admin").map((r) => r.value)).toEqual(["member", "admin"]);
  });

  it("keeps owners out of a manager's hands, and everyone out of a member's", () => {
    const changeable = (viewer: Role) => all.filter((target) => canChangeMember(viewer, target));
    expect(changeable("owner")).toEqual(all);
    expect(changeable("admin")).toEqual(["admin", "member"]);
    expect(changeable("member")).toEqual([]);
  });
});
