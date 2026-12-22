import { describe, it, expect } from "vitest";
import worker, { SignalingRoom, isPushEndpoint } from "../server/cloudflare/worker.js";

/* The Durable Object room, driven with a fake state: no Cloudflare runtime needed. */

function fakeSocket() {
  let att = null;
  return {
    sent: [],
    send(s) { this.sent.push(JSON.parse(s)); },
    serializeAttachment(a) { att = a; },
    deserializeAttachment() { return att; },
    close(code) { this.closed = code; }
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
  const join = async (id, role, extra) => {
    const ws = fakeSocket(); sockets.push(ws);
    await room.webSocketMessage(ws, JSON.stringify({ type: "join", id, role, ...extra }));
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
    const notes = [];
    room._pushToSubs = async (sender, live, note) => { notes.push(note); };
    for (let i = 0; i < 5; i++) {
      await room.webSocketMessage(a, JSON.stringify({ type: "notify", name: "f" + i + ".jpg", fromName: "Phone" }));
    }
    expect(helper.sent.filter((m) => m.type === "notify")).toHaveLength(5);
    expect(notes.map((n) => n.name)).toEqual(["f0.jpg"]);
  });

  it("hands each woken device its own copy of the file name, once", async () => {
    const { room, store } = makeRoom();
    const note = { name: "trip.jpg", fromName: "Laptop", ts: Date.now() };
    store.set("notify:ipad", note);
    store.set("notify:iphone", note);
    const read = async (device) => (await room.fetch(new Request("https://w/last-notify?room=r&device=" + device))).json();
    expect((await read("ipad")).name).toBe("trip.jpg");
    expect((await read("iphone")).name).toBe("trip.jpg");
    expect(await read("ipad")).toEqual({});
    expect(store.size).toBe(0);
  });
});

describe("a device that comes back before its old socket is gone", () => {
  it("replaces the old socket, gets its signals, and is not announced as gone", async () => {
    const { room, sockets, join } = makeRoom();
    const pc = await join("pc"), old = await join("phone");
    const fresh = await join("phone", undefined, { takeover: true });
    expect(old.closed).toBe(4001);
    await room.webSocketMessage(pc, JSON.stringify({ type: "signal", to: "phone", data: 1 }));
    expect(fresh.sent.some((m) => m.type === "signal")).toBe(true);
    expect(old.sent.some((m) => m.type === "signal")).toBe(false);
    await room.webSocketClose(old); sockets.splice(sockets.indexOf(old), 1);
    expect(pc.sent.some((m) => m.type === "peer-left")).toBe(false);
    await room.webSocketClose(fresh);
    expect(pc.sent.filter((m) => m.type === "peer-left")).toHaveLength(1);
  });

  it("prefers the newest socket for older apps that don't take over", async () => {
    const { room, join } = makeRoom();
    const pc = await join("pc"), old = await join("phone");
    await new Promise((r) => setTimeout(r, 5));
    const fresh = await join("phone");
    await room.webSocketMessage(pc, JSON.stringify({ type: "signal", to: "phone", data: 1 }));
    expect([old, fresh].map((s) => s.sent.some((m) => m.type === "signal"))).toEqual([false, true]);
  });
});

describe("what the server accepts", () => {
  it("relays nothing from a socket that never joined, and stamps the real sender", async () => {
    const { room, sockets, join } = makeRoom();
    const a = await join("a"), b = await join("b");
    const ghost = fakeSocket(); sockets.push(ghost);
    await room.webSocketMessage(ghost, JSON.stringify({ type: "notify", name: "x" }));
    await room.webSocketMessage(ghost, JSON.stringify({ type: "signal", to: "b", data: 1 }));
    await room.webSocketMessage(a, JSON.stringify({ type: "notify", _from: "b", name: "n".repeat(5000), extra: 1 }));
    const got = b.sent.filter((m) => m.type === "notify" || m.type === "signal");
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ _from: "a", name: "n".repeat(200) });
    expect(got[0].extra).toBeUndefined();
  });

  it("only pushes to real push services", () => {
    for (const ok of ["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/x", "https://updates.push.services.mozilla.com/x", "https://wns2-by3p.notify.windows.com/w/x"])
      expect(isPushEndpoint(ok)).toBe(true);
    for (const bad of ["http://fcm.googleapis.com/x", "https://evil.test/", "https://fcm.googleapis.com.evil.test/", "https://evilpush.apple.com/", "https://fcm.googleapis.com:8443/", "nonsense"])
      expect(isPushEndpoint(bad)).toBe(false);
  });

  it("refuses a request with no proper room", async () => {
    const res = await worker.fetch(new Request("https://w/last-notify?room=default"), {});
    expect(res.status).toBe(400);
  });
});
