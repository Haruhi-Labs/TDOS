declare module "virtual:fleet-actor" {
  const model: import("../../shared/game/ai/policy/fleet/model.js").Model | null;
  export default model;
}
