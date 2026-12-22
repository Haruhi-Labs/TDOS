import type { ServerOptions } from "ws";
import "./contracts.js";
import { PORT, MAX_PAYLOAD_BYTES } from "../../server/config.js";
import { TICK_DT } from "../../shared/game/foundation/constants.js";

export const serverOptions: ServerOptions = { port: PORT, maxPayload: MAX_PAYLOAD_BYTES };
export const tickMilliseconds: number = TICK_DT * 1000;
export const nodeOnly: "document" extends keyof typeof globalThis ? never : true = true;
