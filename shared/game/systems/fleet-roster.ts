interface RosterMember {
  readonly team: { readonly match: object };
  readonly key: string;
  readonly id: number;
  readonly isAuxiliary: boolean;
  readonly kind: string;
}
type Slots<Member> = Readonly<Record<"main" | "sub1" | "sub2", Member>>;

// 固定槽位与额外舰船只有一个发布者；容器不可变，成员关系由这里校验。
export class FleetRoster<Member extends RosterMember> {
  #owner;
  #ships!: Slots<Member>;
  #extra: readonly Member[] = Object.freeze([]);
  constructor(owner: Member["team"]) { this.#owner = owner; }
  get ships() { return this.#ships; }
  get extra() { return this.#extra; }
  initialize(ships: Slots<Member>) {
    if (this.#ships) throw new Error("舰队固定槽位不能重复初始化");
    for (const key of ["main", "sub1", "sub2"] as const) {
      const ship = ships[key];
      if (!ship || ship.team !== this.#owner || ship.key !== key || ship.isAuxiliary) throw new Error("舰队固定槽位归属无效");
    }
    this.#ships = Object.freeze({ ...ships });
  }
  accepts(ship: Member) {
    if (!ship?.isAuxiliary || ship.team.match !== this.#owner.match || ship.kind !== "ship") return false;
    if (Object.hasOwn(this.#ships || {}, ship.key)) return false;
    if (this.#extra.some((member) => member === ship || member.id === ship.id || member.key === ship.key)) return false;
    return true;
  }
  add(ship: Member) {
    if (ship?.team !== this.#owner || !this.accepts(ship)) return false;
    this.#extra = Object.freeze([...this.#extra, ship]);
    return true;
  }
  remove(ship: Member) {
    if (!this.#extra.includes(ship)) return false;
    this.#extra = Object.freeze(this.#extra.filter((member) => member !== ship));
    return true;
  }
}
