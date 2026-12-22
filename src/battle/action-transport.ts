import { isMatchAction } from "../../shared/protocol/match-actions.js";
import type { InputEnvelope, MatchAction } from "../../shared/protocol/match-actions.js";

type CanSend = (action: MatchAction) => boolean;

interface LocalOptions {
  submitAction?: (seat: string, action: MatchAction) => boolean;
  seat?: string;
  canSend?: CanSend;
  onAccepted?: (action: MatchAction) => void;
}

interface RemoteSender {
  canSend: CanSend;
  nextSequence: () => number;
  sendEnvelope: (envelope: InputEnvelope) => void;
}

type RemoteOptions = { now?: () => number } & (
  | RemoteSender
  | (Partial<RemoteSender> & { canSend?: undefined })
);

export function createLocalBattleActionTransport({
  submitAction,
  seat = "A",
  canSend = () => true,
  onAccepted = () => {},
}: LocalOptions = {}) {
  return {
    send(action: MatchAction): boolean {
      if (!submitAction || !canSend(action) || !isMatchAction(action)) {
        return false;
      }
      const accepted = submitAction(seat, action);
      if (accepted) {
        onAccepted(action);
      }
      return accepted;
    },
  };
}

export function createRemoteBattleActionTransport({
  canSend,
  nextSequence,
  sendEnvelope,
  now = Date.now,
}: RemoteOptions = {}) {
  return {
    send(action: MatchAction): number | null {
      if (!isMatchAction(action) || !canSend || !canSend(action)) {
        return null;
      }
      const seq = nextSequence();
      sendEnvelope({
        type: "input",
        seq,
        action,
        clientTime: now(),
      });
      return seq;
    },
  };
}
