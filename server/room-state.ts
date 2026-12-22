import type { Room } from "./room.js";

// 生命周期写入由房间聚合提交，调用方只负责后续广播和统计消费。
export function beginRoomMatch(room: Room, options: Parameters<Room["begin"]>[0]) { return room.begin(options); }
export function startRoomRunning(room: Room, now: number) { return room.startRunning(now); }
export function finishRoomMatch(room: Room, now: number, delay: number, buildResult: Parameters<Room["finish"]>[2]) { return room.finish(now, delay, buildResult); }
