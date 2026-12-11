import { describe, it, expect } from "vitest";
import { SignalingRoom } from "../server/cloudflare/worker.js";

/* The Durable Object room, driven with a fake state: no Cloudflare runtime needed. */

function fakeSocket() {
  let att = null;
  return {
    sent: [],
    send(s) { this.sent.push(JSON.parse(s)); },
    serializeAttachment(a) { att = a; },
    deserializeAttachment() { return att; }
  };
}

function makeRoom() {
  const sockets = [];
  const store = new Map();
  const state = {
    storage: {
      sql: { exec: () => ({ toArray: () => [] }) },
      put: async (k, v) => { store.set(k, v); },
      get: async (k) => store.get(k),
      delete: async (k) => { store.delete(k); }
    },
    getWebSockets: () => sockets
  };
  const room = new SignalingRoom(state, {});
  const join = async (id, role) => {
    const ws = fakeSocket(); sockets.push(ws);
    await room.webSocketMessage(ws, JSON.stringify({ type: "join", id, role }));
    return ws;
  };
  return { room, store, sockets, join };
}

describe("signalling room limits", () => {
  it("caps listener sockets, but lets the same helper rejoin", async () => {
    const { join } = makeRoom();
    for (let i = 0; i < 6; i++) await join("desk" + i + "#helper", "listener");
    const extra = await join("desk9#helper", "listener");
    expect(extra.sent.map((m) => m.type)).toContain("full");
    const again = await join("desk0#helper", "listener");
    expect(again.sent.map((m) => m.type)).not.toContain("full");
  });

  it("relays every notify live but pushes at most once per gap", async () => {
    const { room, store, join } = makeRoom();
    const a = await join("phone");
    const helper = await join("desk#helper", "listener");
    let puts = 0;
    const realPut = room.state.storage.put;
    room.state.storage.put = async (k, v) => { puts++; return realPut(k, v); };
    for (let i = 0; i < 5; i++) {
      await room.webSocketMessage(a, JSON.stringify({ type: "notify", name: "f" + i + ".jpg", fromName: "Phone" }));
    }
    expect(helper.sent.filter((m) => m.type === "notify")).toHaveLength(5);   // live fanout untouched
    expect(puts).toBe(1);                                                    // one push round
    expect(store.get("lastNotify").name).toBe("f0.jpg");
  });
});
