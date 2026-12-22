import { startRoomRunning, finishRoomMatch } from "./room-state.js";
import { TICK_DT } from "../shared/game/foundation/constants.js";
import { createFixedStepClock } from "../shared/game/runtime/fixed-step-clock.js";
import {
  FINISHED_ROOM_CLOSE_DELAY_MS,
  LOOP_IDLE_MS,
  MAX_CATCHUP_STEPS,
  SNAPSHOT_INTERVAL,
} from "./config.js";
import type { Room, RoomResult } from "./room.js";

type RuntimeOptions = {
  rooms: ReadonlyMap<string, Room>;
  applyQueuedInputs: (room: Room) => void;
  sendSnapshot: (room: Room) => void;
  sendRoomStateToMembers: (room: Room) => void;
  broadcastLobby: () => void;
  buildMatchResult: (room: Room, now: number) => RoomResult;
  closeRoom: (roomId: string, reason: string) => void;
  onMatchFinished?: (room: Room, time: number) => void;
  onTickSample?: ((duration: number, activeRooms: number) => void) | null;
  onLoopAdvance?: ((steps: number) => void) | null;
  finishedRoomCloseDelayMs?: number;
  now?: () => number;
  highResNow?: () => number;
  schedule?: (callback: () => void, delay: number) => void;
  tickDt?: number;
  snapshotInterval?: number;
  maxCatchupSteps?: number;
  loopIdleMs?: number;
};

export function createMatchRuntime({
  rooms,
  applyQueuedInputs,
  sendSnapshot,
  sendRoomStateToMembers,
  broadcastLobby,
  buildMatchResult,
  closeRoom,
  onMatchFinished = () => {},
  onTickSample = null,
  onLoopAdvance = null,
  finishedRoomCloseDelayMs = FINISHED_ROOM_CLOSE_DELAY_MS,
  now = Date.now,
  highResNow = () => performance.now(),
  schedule = setTimeout,
  tickDt = TICK_DT,
  snapshotInterval = SNAPSHOT_INTERVAL,
  maxCatchupSteps = MAX_CATCHUP_STEPS,
  loopIdleMs = LOOP_IDLE_MS,
}: RuntimeOptions) {
  const closeDelayMs = Number.isFinite(Number(finishedRoomCloseDelayMs))
    ? Math.max(0, Number(finishedRoomCloseDelayMs))
    : FINISHED_ROOM_CLOSE_DELAY_MS;
  const clock = createFixedStepClock({
    stepSeconds: tickDt,
    maxCatchupSteps,
    maxFrameSeconds: 0.25,
    initialTimeMs: now(),
  });

  function tickRooms() {
    const tickStartMs = onTickSample ? highResNow() : 0;
    let activeRunningRooms = 0;
    for (const room of rooms.values()) {
      const currentTime = now();
      if (
        room.status === "finished"
        && Number(room.closesAt) > 0
        && currentTime >= Number(room.closesAt)
      ) {
        closeRoom(room.id, "对局结束，已返回大厅");
        continue;
      }

      if (room.status === "countdown" && room.match) {
        if (!startRoomRunning(room, currentTime)) {
          continue;
        }
        sendRoomStateToMembers(room);
        sendSnapshot(room);
        broadcastLobby();
      }

      if (room.status === "running" && room.match) {
        activeRunningRooms += 1;
        applyQueuedInputs(room);
        room.match.update(tickDt);

        room.advanceSnapshots(tickDt, snapshotInterval, () => sendSnapshot(room));

        if (finishRoomMatch(room, currentTime, closeDelayMs, buildMatchResult)) {
          try {
            onMatchFinished(room, currentTime);
          } catch (error) {
            console.error(`对局统计回调失败：${error instanceof Error ? error.message : String(error)}`);
          }
          sendSnapshot(room);
          sendRoomStateToMembers(room);
          broadcastLobby();
        } else if (room.shouldCloseUncontrolledMatch(currentTime)) {
          closeRoom(room.id, "已无玩家可继续操作，房间已关闭");
        }
      }
    }
    if (onTickSample && activeRunningRooms > 0) {
      onTickSample(Math.max(0, highResNow() - tickStartMs), activeRunningRooms);
    }
  }

  function advanceLoop(currentTimeMs = now()) {
    const executed = clock.advance(currentTimeMs, tickRooms);
    if (onLoopAdvance && executed > 0) {
      onLoopAdvance(executed);
    }
    return executed;
  }

  function runServerLoop() {
    advanceLoop();
    schedule(runServerLoop, loopIdleMs);
  }

  return { advanceLoop, runServerLoop, tickRooms };
}
