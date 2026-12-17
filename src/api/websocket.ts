import type { DescMessage, MessageInitShape, MessageShape } from "@bufbuild/protobuf";
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";

import { serverConnectUrl, type Server } from "./config";

// Bidirectional gRPC streaming over the improbable-eng/grpc-web
// "grpc-websockets" subprotocol the sing-box API service accepts.

export interface GrpcStatus {
  code: number;
  message: string;
}

export interface WebSocketStreamOptions<Req extends DescMessage, Res extends DescMessage> {
  config: Server;
  language: string;
  service: string;
  method: string;
  requestSchema: Req;
  responseSchema: Res;
  onMessage(message: MessageShape<Res>): void;
  onEnd(status: GrpcStatus | null, error?: string): void;
}

export class GrpcWebSocketStream<Req extends DescMessage, Res extends DescMessage> {
  private socket: WebSocket | null = null;
  private buffer = new Uint8Array(0);
  private pendingSends: Uint8Array<ArrayBuffer>[] = [];
  private opened = false;
  private ended = false;
  private headersSeen = false;
  private status: GrpcStatus | null = null;

  constructor(private options: WebSocketStreamOptions<Req, Res>) {
    const baseUrl = serverConnectUrl(options.config.url).replace(/^http/i, "ws");
    let socket: WebSocket;
    try {
      socket = new WebSocket(`${baseUrl}/${options.service}/${options.method}`, [
        "grpc-websockets",
      ]);
    } catch (error) {
      queueMicrotask(() => this.end(null, String(error)));
      return;
    }
    this.socket = socket;
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
      if (this.ended) {
        return;
      }
      let headers = `content-type: application/grpc-web+proto\r\nx-grpc-web: 1\r\naccept-language: ${options.language}\r\n`;
      if (options.config.secret) {
        headers += `authorization: Bearer ${options.config.secret}\r\n`;
      }
      socket.send(new TextEncoder().encode(headers));
      this.opened = true;
      for (const pending of this.pendingSends) {
        socket.send(pending);
      }
      this.pendingSends = [];
    };
    socket.onmessage = (event) => {
      this.receive(new Uint8Array(event.data as ArrayBuffer));
    };
    socket.onerror = () => {
      this.end(null, "websocket connection failed");
    };
    socket.onclose = (event) => {
      if (this.status) {
        this.end(this.status);
      } else {
        this.end(null, event.reason || "websocket closed unexpectedly");
      }
    };
  }

  send(message: MessageInitShape<Req>) {
    if (this.ended || this.socket === null) {
      return;
    }
    const data = toBinary(this.options.requestSchema, create(this.options.requestSchema, message));
    const frame = new Uint8Array(6 + data.length);
    frame[2] = (data.length >>> 24) & 0xff;
    frame[3] = (data.length >>> 16) & 0xff;
    frame[4] = (data.length >>> 8) & 0xff;
    frame[5] = data.length & 0xff;
    frame.set(data, 6);
    if (this.opened) {
      if (this.socket.readyState === WebSocket.OPEN) {
        this.socket.send(frame);
      }
    } else {
      this.pendingSends.push(frame);
    }
  }

  close() {
    if (this.ended) {
      return;
    }
    this.ended = true;
    this.pendingSends = [];
    this.buffer = new Uint8Array(0);
    this.socket?.close();
  }

  private end(status: GrpcStatus | null, error?: string) {
    if (this.ended) {
      return;
    }
    this.ended = true;
    this.pendingSends = [];
    this.buffer = new Uint8Array(0);
    this.socket?.close();
    this.options.onEnd(status, error);
  }

  private receive(chunk: Uint8Array) {
    if (this.ended || chunk.byteLength === 0) {
      return;
    }
    let data: Uint8Array;
    if (this.buffer.byteLength === 0) {
      data = chunk;
    } else {
      data = new Uint8Array(this.buffer.byteLength + chunk.byteLength);
      data.set(this.buffer);
      data.set(chunk, this.buffer.byteLength);
      this.buffer = new Uint8Array(0);
    }

    let offset = 0;
    while (!this.ended && data.byteLength - offset >= 5) {
      const flag = data[offset];
      const length =
        ((data[offset + 1] << 24) |
          (data[offset + 2] << 16) |
          (data[offset + 3] << 8) |
          data[offset + 4]) >>>
        0;
      if (data.byteLength - offset < 5 + length) {
        break;
      }
      const body = data.subarray(offset + 5, offset + 5 + length);
      offset += 5 + length;
      if ((flag & 0x80) !== 0) {
        this.receiveMetadata(body);
      } else {
        try {
          this.options.onMessage(fromBinary(this.options.responseSchema, body));
        } catch (error) {
          this.end(null, `decode response: ${String(error)}`);
          return;
        }
      }
    }

    if (!this.ended && offset < data.byteLength) {
      this.buffer = data.slice(offset);
    }
  }

  private receiveMetadata(body: Uint8Array) {
    const text = new TextDecoder().decode(body);
    const headers: Record<string, string> = {};
    for (const line of text.split("\r\n")) {
      const separator = line.indexOf(":");
      if (separator <= 0) {
        continue;
      }
      headers[line.slice(0, separator).trim().toLowerCase()] = line.slice(separator + 1).trim();
    }
    if (!this.headersSeen && !("grpc-status" in headers)) {
      this.headersSeen = true;
      return;
    }
    const rawStatus = headers["grpc-status"] ?? "";
    const code = /^\d+$/.test(rawStatus) ? Number(rawStatus) : 2;
    let message = headers["grpc-message"] ?? "";
    try {
      message = decodeURIComponent(message);
    } catch {
      message = headers["grpc-message"] ?? "";
    }
    this.status = { code, message };
    this.end(this.status);
  }
}
