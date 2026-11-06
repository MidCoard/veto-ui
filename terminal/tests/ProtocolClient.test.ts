import { afterEach, describe, expect, test, spyOn } from "bun:test";
import type { ServerWebSocket } from "bun";
import { ProtocolClient, MAX_FRAME_BYTES } from "../src/ProtocolClient";
import type { ClientFrame, ServerFrame } from "../../src/protocol";

// Bun 1.4.4 exposes native read backpressure; the pinned 1.3.11 types predate these methods.
type Peer = ServerWebSocket<undefined> & { pause(): void; resume(): void };
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
});

test("authentication headers reach only the selected WebSocket server, never a redirect", async () => {
  let destinationRequests = 0;
  const destination = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      destinationRequests++;
      return new Response(null, { status: 400 });
    },
  });
  cleanups.push(async () => {
    await destination.stop();
  });
  const receivedTokens: (string | null)[] = [];
  const redirect = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      receivedTokens.push(request.headers.get("X-Veto-Session-Token"));
      return new Response(null, {
        status: 302,
        headers: {
          Location: `http://127.0.0.1:${destination.port}/ws/veto/terminal`,
        },
      });
    },
  });
  cleanups.push(async () => {
    await redirect.stop();
  });
  await expect(
    ProtocolClient.connect({
      address: `ws://127.0.0.1:${redirect.port}/ws/veto/terminal`,
      token: "synthetic-upgrade-token",
      cwd: ".",
      version: "1.0.100",
      onFrame: () => {},
      onClose: () => {},
    }),
  ).rejects.toThrow();
  expect(receivedTokens).toEqual(["synthetic-upgrade-token"]);
  expect(destinationRequests).toBe(0);
});

function backend(onFrame: (frame: ClientFrame, socket: Peer) => void) {
  const sockets = new Set<ServerWebSocket<undefined>>();
  const server = Bun.serve<undefined>({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      if (server.upgrade(request)) return;
      return new Response(null, { status: 400 });
    },
    websocket: {
      maxPayloadLength: MAX_FRAME_BYTES,
      backpressureLimit: MAX_FRAME_BYTES,
      idleTimeout: 0,
      open: (socket) => {
        sockets.add(socket);
      },
      close: (socket) => {
        sockets.delete(socket);
      },
      message(socket, message) {
        expect(typeof message).toBe("string");
        onFrame(JSON.parse(String(message)) as ClientFrame, socket as Peer);
      },
    },
  });
  cleanups.push(async () => {
    for (const socket of sockets) socket.terminate();
    await server.stop();
  });
  return `ws://127.0.0.1:${server.port}/ws/veto/terminal`;
}

async function connect(
  address: string,
  frames: ServerFrame[] = [],
  closed: (error?: Error) => void = () => {},
) {
  const client = await ProtocolClient.connect({
    address,
    cwd: ".",
    version: "1.0.100",
    onFrame: (frame) => frames.push(frame),
    onClose: closed,
  });
  cleanups.push(() => client.close());
  return client;
}

function welcome(frame: ClientFrame, socket: Peer) {
  if (frame.type === "hello")
    socket.send(
      JSON.stringify({
        type: "welcome",
        version: 5,
        productVersion: "1.0.100",
        seq: frame.seq,
      }),
    );
}

describe("WebSocket client contract", () => {
  test("Welcome and interleaved stream/query messages preserve direction and correlation", async () => {
    const frames: ServerFrame[] = [];
    const address = backend((frame, socket) => {
      welcome(frame, socket);
      if (frame.type === "hello")
        socket.send(
          JSON.stringify({
            type: "prompt",
            seq: 20,
            content: "中文 🚀",
            mask: false,
          }),
        );
      else if (frame.type === "hint") {
        socket.send(
          JSON.stringify({
            type: "prompt",
            seq: 21,
            content: "stream continues",
            mask: false,
          }),
        );
        socket.send(
          JSON.stringify({
            type: "hint_result",
            seq: frame.seq,
            hint: { placeholder: "argument", description: null },
          }),
        );
      }
    });
    const client = await connect(address, frames);
    const result = await client.query("hint", "/help");
    expect(result.type).toBe("hint_result");
    expect(frames.map((frame) => frame.type)).toEqual([
      "welcome",
      "prompt",
      "prompt",
    ]);
    expect(frames[1]).toMatchObject({ content: "中文 🚀" });
  });

  test("request and reply exceeding 8 MiB survive real WebSocket without truncation", async () => {
    const text = "x".repeat(8 * 1024 * 1024) + "中文 🚀";
    const address = backend((frame, socket) => {
      welcome(frame, socket);
      if (frame.type === "hint")
        socket.send(
          JSON.stringify({
            type: "hint_result",
            seq: frame.seq,
            hint: { placeholder: frame.raw, description: null },
          }),
        );
    });
    const client = await connect(address);
    const reply = await client.query("hint", text);
    expect(
      reply.type === "hint_result" && reply.hint.placeholder === text,
    ).toBe(true);
  }, 15_000);

  test("oversized sends reject locally; invalid backend messages close and reject queries", async () => {
    for (const message of [
      JSON.stringify({ type: "heartbeat" }),
      Buffer.from("binary"),
    ]) {
      let reason: Error | undefined;
      const address = backend((frame, socket) => {
        welcome(frame, socket);
        if (frame.type === "hint") socket.send(message);
      });
      const client = await connect(address, [], (error) => {
        reason = error;
      });
      if (typeof message === "string")
        await expect(
          client.send({
            type: "request",
            seq: 2,
            sessionId: null,
            agentId: null,
            raw: "x".repeat(MAX_FRAME_BYTES),
          }),
        ).rejects.toThrow("Protocol frame exceeds 64 MiB");
      await expect(client.query("hint", "x")).rejects.toThrow(
        typeof message === "string"
          ? "Invalid backend frame"
          : "Expected a WebSocket text message",
      );
      await client.close();
      expect(reason).toBeInstanceOf(Error);
      await expect(client.send({ type: "heartbeat" })).rejects.toThrow();
    }
  });

  test("abort before opening, during Hello and backend termination settle connection ownership once", async () => {
    const hello = Promise.withResolvers<void>();
    const address = backend(() => hello.resolve());
    let notifications = 0;
    for (const alreadyAborted of [true, false]) {
      const abort = new AbortController();
      if (alreadyAborted) abort.abort();
      const result = ProtocolClient.connect({
        address,
        cwd: ".",
        version: "1.0.100",
        signal: abort.signal,
        onFrame: () => {},
        onClose: () => {
          ++notifications;
        },
      }).catch((error: Error) => error);
      if (!alreadyAborted) {
        await hello.promise;
        abort.abort();
      }
      expect(await result).toBeInstanceOf(Error);
    }
    expect(notifications).toBe(2);
    const ending = backend((frame, socket) => {
      if (frame.type === "hello")
        socket.send(
          JSON.stringify({ type: "terminate", reason: "Shutting down" }),
        );
    });
    await expect(
      connect(ending, [], () => {
        ++notifications;
      }),
    ).rejects.toThrow("Shutting down");
    expect(notifications).toBe(3);

    const terminated = Promise.withResolvers<Error | undefined>();
    const welcomed = backend((frame, socket) => {
      welcome(frame, socket);
      if (frame.type === "hello")
        socket.send(
          JSON.stringify({ type: "terminate", reason: "Shutting down" }),
        );
    });
    // Separate WebSocket messages may expose Welcome before the following termination arrives.
    const outcome = await connect(welcomed, [], (error) => {
      ++notifications;
      terminated.resolve(error);
    }).catch((error: Error) => error);
    expect((await terminated.promise)?.message).toBe("Shutting down");
    if (outcome instanceof ProtocolClient) await outcome.close();
    else expect(outcome.message).toBe("Shutting down");
    expect(notifications).toBe(4);
  });

  test("controlled native-buffer pressure bounds writes; drain and close settle senders", async () => {
    const paused = Promise.withResolvers<Peer>();
    const received = Promise.withResolvers<string>();
    const address = backend((frame, socket) => {
      welcome(frame, socket);
      if (frame.type === "hello") {
        socket.pause();
        paused.resolve(socket);
      } else if (frame.type === "request") received.resolve(frame.raw);
    });
    const client = await connect(address);
    const peer = await paused.promise;
    const raw = "x".repeat(36 * 1024 * 1024);
    const request = {
      type: "request",
      seq: 2,
      sessionId: null,
      agentId: null,
      raw,
    } as const;
    const descriptor = Object.getOwnPropertyDescriptor(
      WebSocket.prototype,
      "bufferedAmount",
    )!;
    // Control the native-buffer boundary: a paused peer does not bound OS buffering.
    let bufferedAmount = 1;
    Object.defineProperty(WebSocket.prototype, "bufferedAmount", {
      ...descriptor,
      get: () => bufferedAmount,
    });
    try {
      let settled = false;
      const first = client.send(request).then(() => {
        settled = true;
      });
      await expect(client.send({ ...request, seq: 3 })).rejects.toThrow(
        "output is full",
      );
      expect(settled).toBe(false);
      bufferedAmount = 0;
      peer.resume();
      const [, delivered] = await Promise.all([first, received.promise]);
      expect(delivered).toBe(raw);
      expect(settled).toBe(true);
      bufferedAmount = 1;
      peer.pause();
      const blocked = client
        .send({ ...request, seq: 4 })
        .catch((error: Error) => error);
      await client.close();
      expect(await blocked).toMatchObject({ message: "Connection closed" });
    } finally {
      Object.defineProperty(WebSocket.prototype, "bufferedAmount", descriptor);
    }
  }, 15_000);

  test("directional idle heartbeats, business receive refresh and silence expiry need no ACK state", async () => {
    let now = 1000;
    const clock = spyOn(performance, "now").mockImplementation(() => now);
    const sent: ClientFrame[] = [];
    let reason: Error | undefined;
    const address = backend((frame, socket) => {
      sent.push(frame);
      welcome(frame, socket);
      // Intentionally never acknowledge heartbeats; business replies prove receive liveness.
      if (frame.type === "hint")
        socket.send(
          JSON.stringify({
            type: "hint_result",
            seq: frame.seq,
            hint: { placeholder: null, description: "alive" },
          }),
        );
    });
    try {
      const client = await connect(address, [], (error) => {
        reason = error;
      });
      now = 32_000;
      await Bun.sleep(1100);
      expect(sent.filter((frame) => frame.type === "heartbeat")).toHaveLength(
        1,
      );
      now = 60_000;
      await client.query("hint", "business");
      now = 88_000;
      await Bun.sleep(1100);
      expect(sent.filter((frame) => frame.type === "heartbeat")).toHaveLength(
        1,
      );
      now = 95_000;
      await client.query("hint", "still alive");
      expect(reason).toBeUndefined();
      now = 186_000;
      await Bun.sleep(1100);
      expect(reason?.message).toBe("Backend receive timeout");
    } finally {
      clock.mockRestore();
    }
  }, 10_000);
});
