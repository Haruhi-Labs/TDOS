// 战斗实体的状态与生命周期。
import { nextEntityId } from "../model/model-support.js";

export class Burst {
  declare id: number;
  declare kind: "burst";
  declare x: number;
  declare y: number;
  declare color: string;
  declare radius: number;
  declare life: number;

  constructor(x: number, y: number, color = "#ffdb9b", radius = 7, match: import("./model-support.js").EntityOwner | null = null) {
    this.id = nextEntityId(match);
    this.kind = "burst";
    this.x = x;
    this.y = y;
    this.color = color;
    this.radius = radius;
    this.life = 0.35;
  }

  update(dt: number) {
    this.life -= dt;
    this.radius += 60 * dt;
  }

  serialize() {
    return {
      id: this.id,
      kind: this.kind,
      x: this.x,
      y: this.y,
      color: this.color,
      radius: this.radius,
      life: this.life,
    };
  }
}
