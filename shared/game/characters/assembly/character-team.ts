import type { Team } from "../../model/team.js";
import type { CharacterExtension, TeamCapabilities, Effects } from "./types.js";
import { CHARACTER_EXTENSIONS } from "./registry.js";
import { compileHooks, composeCapabilities, TEAM_HOOKS, projectExtensions } from "./extension-contract.js";

export function createTeamCharacters(team: Team, facing: number, extensions: readonly CharacterExtension[] = CHARACTER_EXTENSIONS) {
  const parts = extensions.filter((extension) => extension.createTeam).map((extension) => extension.createTeam!(team, facing));
  const hooks = compileHooks(parts, TEAM_HOOKS);
  const capabilities = composeCapabilities(parts);
  let effectView: Readonly<Effects>;
  const result = {
    get effects() {
      const fields = projectExtensions(parts, "effects") as Effects;
      if (!effectView || Object.keys(fields).some((key) => fields[key as keyof Effects] !== effectView[key as keyof Effects])) effectView = Object.freeze(fields);
      return effectView;
    },
    initializeMembers: () => hooks.all("initializeMembers"),
    clearPositive: (preserve: boolean) => hooks.all("clearPositive", preserve).some(Boolean),
    afterMovement: (dt: number) => hooks.all("afterMovement", dt),
  };
  for (const key of Object.keys(capabilities)) if (Object.hasOwn(result, key)) throw new Error(`角色能力覆盖生命周期：${key}`);
  Object.defineProperties(result, Object.getOwnPropertyDescriptors(capabilities));
  return Object.freeze(result as typeof result & TeamCapabilities);
}
