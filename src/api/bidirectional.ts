import type {
  DescMessage,
  DescMethodBiDiStreaming,
  MessageInitShape,
  MessageShape,
} from "@bufbuild/protobuf";

import type { Server } from "./config";
import { GrpcWebSocketStream, type GrpcStatus } from "./websocket";

export type { GrpcStatus };

export interface BidirectionalStream<I extends DescMessage> {
  send(message: MessageInitShape<I>): void;
  close(): void;
}

export interface BidirectionalStreamHandlers<O extends DescMessage> {
  onMessage(message: MessageShape<O>): void;
  onEnd(status: GrpcStatus | null, error?: string): void;
}

export function openBidirectionalStream<I extends DescMessage, O extends DescMessage>(
  config: Server,
  language: string,
  method: DescMethodBiDiStreaming<I, O>,
  handlers: BidirectionalStreamHandlers<O>,
): BidirectionalStream<I> {
  return new GrpcWebSocketStream({
    config,
    language,
    service: method.parent.typeName,
    method: method.name,
    requestSchema: method.input,
    responseSchema: method.output,
    onMessage: handlers.onMessage,
    onEnd: handlers.onEnd,
  });
}
