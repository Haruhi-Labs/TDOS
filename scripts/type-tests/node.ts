import type { ServerOptions } from "ws";
import "./contracts.js";
import { Room, type RoomStatus } from "../../server/room.js";
import { createInputQueue } from "../../server/input-queue.js";
import { createGameIdentityVerifier } from "../../server/game-identity.js";
import type { StoredRecord, PublicLeaderboard } from "../../server/statistics-store.js";
import type { createSnapshotStream } from "../../server/snapshot-stream.js";
import { PORT, MAX_PAYLOAD_BYTES } from "../../server/config.js";
import { TICK_DT } from "../../shared/game/foundation/constants.js";

const room = new Room({ formatId: "3v3", status: "waiting" });
const status: RoomStatus = room.status;
const pending: readonly number[] = createInputQueue().inspect({ roomId: null }).pendingSequences;
const verification = createGameIdentityVerifier().verifyAndConsume(null);
const nickname: string | null = verification.ok ? verification.identity.nickname : null;
declare const stream: ReturnType<typeof createSnapshotStream>;
const spectator: Parameters<typeof stream.sendSnapshotToPlayer>[2] = { spectating: true, ackSeq: 0 };
declare const record: StoredRecord;
declare const board: PublicLeaderboard;
const winner = record.schemaVersion === 3 ? record.outcome : record.winnerSeat;
const games: number = board.modes.multiplayer.lineups[0].games;

export const serverOptions: ServerOptions = { port: PORT, maxPayload: MAX_PAYLOAD_BYTES };
export const tickMilliseconds: number = TICK_DT * 1000;
export const nodeOnly: "document" extends keyof typeof globalThis ? never : true = true;
