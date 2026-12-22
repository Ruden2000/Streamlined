import { describe, it, expect } from "vitest";
import worker, { rateLimitKey } from "../server/cloudflare/worker.js";

/* The Worker entry rate-limits per client before routing to a room, because
   code guessing hits a different room (Durable Object) on every attempt. */

const IP = "203.0.113.7";
const join = (room = "0123456789abcdef") =>
  new Request(`https://sig.example/?room=${room}`, { headers: { upgrade: "websocket", "cf-connecting-ip": IP } });

function fakeEnv({ allow = true, limiter = true } = {}) {
  const env = {
    keys: [],
    routed: 0,
    SIGNALING_ROOM: {
      idFromName: (n) => n,
      get: () => ({ fetch: async () => { env.routed++; return new Response("ok"); } })
    }
  };
  if (limiter) env.RATE_LIMITER = { limit: async ({ key }) => { env.keys.push(key); return { success: allow }; } };
  return env;
}

describe("signalling worker rate limiting", () => {
  it("counts a WebSocket room join, keyed by something that includes the client IP", () => {
    const key = rateLimitKey(join(), new URL(join().url));
    expect(typeof key).toBe("string");
    expect(key).toContain(IP);
  });

  it("refuses a join with 429 when the budget is spent, without touching the room", async () => {
    const env = fakeEnv({ allow: false });
    const res = await worker.fetch(join(), env);
    expect(res.status).toBe(429);
    expect(env.routed).toBe(0);
  });

  it("routes the join to its room when under budget", async () => {
    const env = fakeEnv({ allow: true });
    await worker.fetch(join(), env);
    expect(env.keys.length).toBe(1);
    expect(env.routed).toBe(1);
  });

  it("guessing across different rooms shares one budget", async () => {
    const env = fakeEnv();
    await worker.fetch(join("1111111111111111"), env);
    await worker.fetch(join("2222222222222222"), env);
    expect(env.keys.length).toBe(2);
    expect(env.keys[0]).toBe(env.keys[1]);
  });

  it("counts /turn and push/notify endpoints, with /turn on its own budget", () => {
    const req = (path) => new Request(`https://sig.example${path}?room=0123456789abcdef`, { headers: { "cf-connecting-ip": IP } });
    const key = (path) => rateLimitKey(req(path), new URL(req(path).url));
    const roomKey = rateLimitKey(join(), new URL(join().url));
    expect(key("/turn")).toContain(IP);
    expect(key("/turn")).not.toBe(roomKey);
    for (const p of ["/subscribe", "/fcm-register", "/last-notify"]) expect(key(p)).toBe(roomKey);
    expect(key("/")).toBeNull();                 // plain info page
  });

  it("still works when the binding isn't configured", async () => {
    const env = fakeEnv({ limiter: false });
    await worker.fetch(join(), env);
    expect(env.routed).toBe(1);
  });
});
