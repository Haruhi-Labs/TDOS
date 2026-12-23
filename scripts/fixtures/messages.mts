import type { BattleState, BattleOutcome } from "../../shared/protocol/battle-state.types.js";
import type { OnlineRoom, RoomPlayer, LobbyRoom } from "../../src/online/room-readiness.js";

export type TestState = BattleState & {
  seatOrder?: readonly string[]; outcome?: BattleOutcome | null; formatId?: string;
  selectedShips?: Record<string, string>;
};
export type TestRoom = OnlineRoom & {
  players: readonly (RoomPlayer & { ready?: boolean; playerId?: string | null; isBot?: boolean })[];
  countdownEndsAt?: number; roomId: string; capacity: number;
};
export type TestMessage = {
  type: string; code?: string; message?: string; protocolVersion: number; playerId: string;
  reason?: string; reasonCode?: string; blockedType?: string; roomFeatures: string[];
  roomFormats: string[]; stateSchemas: string[]; rulesetVersion?: string; roomKinds: string[];
  stats: { gameVersion: string; modes: Record<string, { matches: number; totalMatches: number; currentVersionMatches: number }> };
  serverRulesetVersion?: string; clientRulesetVersion?: string; accepted?: boolean;
  pingId?: number; capacity?: number;
  roomId: string; room: TestRoom; rooms: LobbyRoom[];
  self: { seat: string | null; spectating: boolean; isHost?: boolean; isOwner?: boolean; sideId?: string };
  state: TestState; snapshotSeq: number; baseSnapshotSeq: number; ackSeq: number; serverFrame: number;
  streamTier: number; snapshotRate: number; tick: number;
  radar?: { active: boolean; contacts: readonly {id: number}[] } | null;
  patch?: import("../../shared/network-patch.js").StatePatch;
};
export type Waiter = {
  predicate: (message: TestMessage) => unknown;
  timer: NodeJS.Timeout;
  resolve(message: TestMessage): void;
};
