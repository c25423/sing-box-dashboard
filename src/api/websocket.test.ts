import { create, toBinary } from "@bufbuild/protobuf";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ClashModeSchema } from "../gen/daemon/started_service_pb";
import { GrpcWebSocketStream, type GrpcStatus } from "./websocket";

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];
  static throwOnConstruct: Error | null = null;

  readonly url: string;
  readonly protocols: string | string[] | undefined;
  binaryType = "blob";
  readyState = FakeWebSocket.CONNECTING;
  sent: Uint8Array[] = [];
  closed = false;

  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;

  constructor(url: string, protocols?: string | string[]) {
    if (FakeWebSocket.throwOnConstruct) {
      throw FakeWebSocket.throwOnConstruct;
    }
    this.url = url;
    this.protocols = protocols;
    FakeWebSocket.instances.push(this);
  }

  send(data: Uint8Array) {
    this.sent.push(new Uint8Array(data));
  }

  close() {
    this.closed = true;
    this.readyState = FakeWebSocket.CLOSED;
  }

  emitOpen() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.(new Event("open"));
  }

  emitBinary(bytes: Uint8Array) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    this.onmessage?.({ data: copy.buffer } as MessageEvent);
  }

  emitError() {
    this.onerror?.(new Event("error"));
  }

  emitClose(reason = "") {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ reason } as CloseEvent);
  }
}

function encodeFrame(flag: number, body: Uint8Array): Uint8Array {
  const frame = new Uint8Array(5 + body.byteLength);
  frame[0] = flag;
  frame[1] = (body.byteLength >>> 24) & 0xff;
  frame[2] = (body.byteLength >>> 16) & 0xff;
  frame[3] = (body.byteLength >>> 8) & 0xff;
  frame[4] = body.byteLength & 0xff;
  frame.set(body, 5);
  return frame;
}

function encodeDataFrame(mode: string): Uint8Array {
  return encodeFrame(0x00, toBinary(ClashModeSchema, create(ClashModeSchema, { mode })));
}

function encodeMetadataFrame(text: string): Uint8Array {
  return encodeFrame(0x80, new TextEncoder().encode(text));
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function openStream(options?: {
  url?: string;
  secret?: string;
  language?: string;
  onMessage?: (mode: string) => void;
  onEnd?: (status: GrpcStatus | null, error?: string) => void;
}) {
  const messages: string[] = [];
  const ends: Array<{ status: GrpcStatus | null; error?: string }> = [];
  const stream = new GrpcWebSocketStream({
    config: {
      id: "s1",
      name: "",
      url: options?.url ?? "127.0.0.1:9090",
      secret: options?.secret ?? "",
    },
    language: options?.language ?? "en",
    service: "daemon.StartedService",
    method: "TestBidi",
    requestSchema: ClashModeSchema,
    responseSchema: ClashModeSchema,
    onMessage: (message) => {
      messages.push(message.mode);
      options?.onMessage?.(message.mode);
    },
    onEnd: (status, error) => {
      ends.push({ status, error });
      options?.onEnd?.(status, error);
    },
  });
  return { stream, messages, ends, socket: FakeWebSocket.instances.at(-1) };
}

describe("GrpcWebSocketStream", () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    FakeWebSocket.throwOnConstruct = null;
    vi.stubGlobal("WebSocket", FakeWebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens with grpc-websockets, sends headers, and flushes queued messages", () => {
    const { stream, socket } = openStream({
      url: "https://example.com/api/",
      secret: "top-secret",
      language: "ja",
    });

    expect(socket?.url).toBe("wss://example.com/api/daemon.StartedService/TestBidi");
    expect(socket?.protocols).toEqual(["grpc-websockets"]);
    expect(socket?.binaryType).toBe("arraybuffer");

    // Queued before open.
    stream.send({ mode: "rule" });
    expect(socket?.sent).toHaveLength(0);

    socket!.emitOpen();
    expect(socket?.sent).toHaveLength(2);
    const headerText = new TextDecoder().decode(socket!.sent[0]);
    expect(headerText).toContain("content-type: application/grpc-web+proto\r\n");
    expect(headerText).toContain("x-grpc-web: 1\r\n");
    expect(headerText).toContain("accept-language: ja\r\n");
    expect(headerText).toContain("authorization: Bearer top-secret\r\n");

    const queuedPayload = toBinary(ClashModeSchema, create(ClashModeSchema, { mode: "rule" }));
    const sentFrame = socket!.sent[1];
    expect(sentFrame[0]).toBe(0);
    expect(sentFrame[1]).toBe(0);
    expect(sentFrame[5]).toBe(queuedPayload.byteLength);
    expect(sentFrame.subarray(6)).toEqual(queuedPayload);

    // Sent after open.
    stream.send({ mode: "global" });
    expect(socket?.sent).toHaveLength(3);
  });

  it("decodes single, multi-frame, and split chunks cleanly", () => {
    const { messages, ends, socket } = openStream();
    socket!.emitOpen();

    // Response headers frame (no grpc-status) does not end the stream.
    socket!.emitBinary(encodeMetadataFrame("content-type: application/grpc-web+proto\r\n"));
    expect(ends).toHaveLength(0);

    // Single complete frame in one chunk (fast path with empty buffer).
    socket!.emitBinary(encodeDataFrame("one"));
    expect(messages).toEqual(["one"]);

    // Multiple frames packed in one chunk plus a partial trailing frame.
    const frameTwo = encodeDataFrame("two");
    const frameThree = encodeDataFrame("three");
    const frameFour = encodeDataFrame("four");
    const splitPoint = 3; // inside the 5-byte frame header of frameFour
    socket!.emitBinary(concatBytes(frameTwo, frameThree, frameFour.subarray(0, splitPoint)));
    expect(messages).toEqual(["one", "two", "three"]);

    // Remaining bytes of frameFour plus a trailers frame split mid-payload.
    const trailers = encodeMetadataFrame("grpc-status: 0\r\ngrpc-message: all%20good\r\n");
    socket!.emitBinary(concatBytes(frameFour.subarray(splitPoint), trailers.subarray(0, 10)));
    expect(messages).toEqual(["one", "two", "three", "four"]);
    expect(ends).toHaveLength(0);

    socket!.emitBinary(trailers.subarray(10));
    expect(ends).toEqual([{ status: { code: 0, message: "all good" }, error: undefined }]);
    expect(socket!.closed).toBe(true);
  });

  it("parses grpc-status strictly and defaults malformed or empty values to code 2", () => {
    for (const [trailer, expectedCode] of [
      ["grpc-status:\r\n", 2],
      ["grpc-status:   \r\n", 2],
      ["grpc-status: abc\r\n", 2],
      ["grpc-status: -1\r\n", 2],
      ["grpc-status: 12\r\ngrpc-message: %E0%A4%A\r\n", 12],
    ] as const) {
      const { ends, socket } = openStream();
      socket!.emitOpen();
      socket!.emitBinary(encodeMetadataFrame(trailer));
      expect(ends).toHaveLength(1);
      expect(ends[0].status?.code).toBe(expectedCode);
    }

    // Missing grpc-status on a second metadata frame (after response headers) also maps to code 2.
    const { ends, socket } = openStream();
    socket!.emitOpen();
    socket!.emitBinary(encodeMetadataFrame("x-init: 1\r\n"));
    expect(ends).toHaveLength(0);
    socket!.emitBinary(encodeMetadataFrame("x-trailer-only: 1\r\n"));
    expect(ends).toEqual([{ status: { code: 2, message: "" }, error: undefined }]);
  });

  it("stops scanning remaining frames when onMessage closes the stream or decode fails", () => {
    let streamRef: GrpcWebSocketStream<typeof ClashModeSchema, typeof ClashModeSchema> | null =
      null;
    const { stream, messages, ends, socket } = openStream({
      onMessage: (mode) => {
        if (mode === "stop") {
          streamRef?.close();
        }
      },
    });
    streamRef = stream;
    socket!.emitOpen();
    socket!.emitBinary(concatBytes(encodeDataFrame("stop"), encodeDataFrame("ignored")));
    expect(messages).toEqual(["stop"]);
    expect(ends).toHaveLength(0);

    // Invalid protobuf wire type (field 1, wire type 6 is invalid) triggers decode error.
    const bad = openStream();
    bad.socket!.emitOpen();
    bad.socket!.emitBinary(
      concatBytes(encodeFrame(0x00, new Uint8Array([0x0e])), encodeDataFrame("after-bad")),
    );
    expect(bad.messages).toEqual([]);
    expect(bad.ends).toHaveLength(1);
    expect(bad.ends[0].status).toBeNull();
    expect(bad.ends[0].error).toContain("decode response:");
  });

  it("handles constructor failures, socket errors, and unexpected closes once", async () => {
    FakeWebSocket.throwOnConstruct = new Error("bad url");
    const failed = openStream();
    await Promise.resolve();
    expect(failed.ends).toEqual([{ status: null, error: "Error: bad url" }]);

    FakeWebSocket.throwOnConstruct = null;
    const errored = openStream();
    errored.socket!.emitError();
    errored.socket!.emitClose("ignored after error");
    expect(errored.ends).toEqual([{ status: null, error: "websocket connection failed" }]);

    const closed = openStream();
    closed.socket!.emitClose("server restarting");
    expect(closed.ends).toEqual([{ status: null, error: "server restarting" }]);

    const closedNoReason = openStream();
    closedNoReason.socket!.emitClose("");
    expect(closedNoReason.ends).toEqual([{ status: null, error: "websocket closed unexpectedly" }]);
  });
});
