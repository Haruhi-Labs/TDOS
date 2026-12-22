export const RULESET_VERSION = "ruleset-20261220-02";

export type RulesetCompatibility =
  | { compatible: true; status: "legacy"; localVersion: string; remoteVersion: "" }
  | { compatible: true; status: "compatible"; localVersion: string; remoteVersion: string }
  | { compatible: false; status: "mismatch"; localVersion: string; remoteVersion: string };

export function evaluateRulesetCompatibility(
  remoteVersion?: unknown, localVersion: unknown = RULESET_VERSION,
): RulesetCompatibility {
  const local = String(localVersion || "").trim();
  const remote = String(remoteVersion || "").trim();
  if (!remote) {
    return {
      compatible: true,
      status: "legacy",
      localVersion: local,
      remoteVersion: "",
    };
  }
  return remote === local
    ? { compatible: true, status: "compatible", localVersion: local, remoteVersion: remote }
    : { compatible: false, status: "mismatch", localVersion: local, remoteVersion: remote };
}
