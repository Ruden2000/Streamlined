import { describe, it, expect, beforeAll, beforeEach } from "vitest";

let app;
const sent = [];

beforeAll(async () => {
  globalThis.document = { readyState: "loading", addEventListener() {} };
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  app = await import("../src/app.js");
  app.state.device = { id: "me", name: "Me", type: "desktop" };
  app.Transport.active = { send: (m) => sent.push(m), notifyAll() {}, sendRaw: () => false, bufferedAmount: () => 0, isLive: () => true };
});

beforeEach(() => {
  sent.length = 0;
  app.state.devices.clear();
  app.state.transfers.clear();
  app.state.incoming.clear();
  app.state.pendingOffers.clear();
  app.state.settings.autoAccept = false;
  app.state.settings.trusted = [];
  app.ui.modal = null;
});

const offer = (from, tid) => ({ type: "offer", _from: from, tid, name: "a.txt", size: 3, mime: "text/plain" });

describe("receiving offers", () => {
  it("declines a file from a device that has not been confirmed", async () => {
    app.state.devices.set("x", { id: "x", name: "X", verified: false });
    await app.handleMessage(offer("x", "t1"));
    expect(sent).toEqual([expect.objectContaining({ type: "decline", _to: "x", tid: "t1" })]);
    expect(app.state.pendingOffers.size).toBe(0);
  });

  it("does not let an incoming file replace an open rename prompt", async () => {
    app.state.devices.set("v", { id: "v", name: "V", verified: true });
    let named;
    app.promptRename(new File(["x"], "IMG_1.jpg")).then((n) => { named = n; });
    await app.handleMessage(offer("v", "t2"));
    expect(app.ui.modal).toBe("rename");
    app.settleRename("trip.jpg");
    await Promise.resolve();
    expect(named).toBe("trip.jpg");
    expect(app.ui.modal).toBe("incoming");
    app.answerOffer(false);
  });

  it("skips the rename prompt while an incoming file is on screen", async () => {
    app.state.devices.set("v", { id: "v", name: "V", verified: true });
    await app.handleMessage(offer("v", "t3"));
    expect(app.ui.modal).toBe("incoming");
    expect(await app.promptRename(new File(["x"], "IMG_2.jpg"))).toBe(null);
    expect(app.ui.modal).toBe("incoming");
    app.answerOffer(false);
  });
});

describe("messages from a device that hasn't proved who it is", () => {
  const laptop = (more) => app.state.devices.set("laptop", { id: "laptop", name: "Laptop", type: "laptop", verified: true, pinnedIk: "PIN", online: true, keys: {}, ...more });

  it("cannot unlink or change another device", async () => {
    laptop();
    await app.handleMessage({ type: "bye", _from: "stranger", device: { id: "laptop" } });
    await app.handleMessage({ type: "ping", _from: "stranger", device: { id: "laptop", name: "Hacked", v: 3 } });
    expect(app.state.devices.get("laptop")).toMatchObject({ name: "Laptop", verified: true, pinnedIk: "PIN" });
  });

  it("cannot drop or rename a confirmed device by borrowing its id", async () => {
    laptop({ verified: false });
    await app.handleMessage({ type: "ping", _from: "laptop", device: { id: "laptop", name: "Hacked" } });
    await app.handleMessage({ type: "bye", _from: "laptop", device: { id: "laptop" } });
    expect(app.state.devices.get("laptop")).toMatchObject({ name: "Laptop", pinnedIk: "PIN" });
  });

  it("cannot mark a file delivered or start one", async () => {
    laptop({ verified: false });
    app.state.transfers.set("s9", { id: "s9", dir: "sent", to: "laptop", status: "sending", confirming: true });
    await app.handleMessage({ type: "received", _from: "laptop", tid: "s9" });
    expect(app.state.transfers.get("s9").status).toBe("sending");
  });
});

describe("a link that drops mid-transfer", () => {
  const hooks = () => app.Transport.hooks();

  it("parks both directions, then continues without asking again", async () => {
    app.state.devices.set("p", { id: "p", name: "P", online: true, verified: true, keys: {} });
    const file = new File(["abcdef"], "a.txt", { lastModified: 1 });
    app.state.transfers.set("out", { id: "out", dir: "sent", to: "p", peer: "P", name: "a.txt", status: "sending", _buffer: file });
    app.state.incoming.set("in", { meta: { tid: "in", from: "p", size: 9 }, fid: "p|f", pending: [new Uint8Array(4)], received: 4 });
    app.state.transfers.set("in", { id: "in", fid: "p|f", dir: "received", from: "p", status: "receiving" });
    hooks().onClose("p");
    await new Promise((r) => setTimeout(r, 0));
    expect(app.state.transfers.get("out")).toMatchObject({ status: "failed", interrupted: true });
    expect(app.state.partials.get("p|f").received).toBe(4);
    expect(app.state.devices.get("p")).toMatchObject({ online: false, verified: false, keys: null });

    Object.assign(app.state.devices.get("p"), { online: true, verified: true, keys: {} });
    await app.handleMessage({ type: "offer", _from: "p", tid: "in2", fid: "f", name: "b", size: 9, mime: "", resuming: true });
    expect(sent.at(-1)).toMatchObject({ type: "accept", tid: "in2", resumeFrom: 4 });
    expect(app.state.transfers.has("in")).toBe(false);
    app.state.partials.clear();
  });

  it("asks before accepting a resumed file it never agreed to", async () => {
    app.state.devices.set("p", { id: "p", name: "P", online: true, verified: true, keys: {} });
    await app.handleMessage({ type: "offer", _from: "p", tid: "n1", fid: "new", name: "b", size: 9, resuming: true });
    expect(sent.filter((m) => m.type === "accept")).toEqual([]);
    expect(app.ui.modal).toBe("incoming");
    app.answerOffer(false);
  });
});

describe("answers to a sent file", () => {
  beforeEach(() => { for (const id of ["a", "b"]) app.state.devices.set(id, { id, name: id, verified: true }); });
  const sending = (to) => app.state.transfers.set("s1", { id: "s1", dir: "sent", to, name: "a.txt", size: 3, status: "awaiting", _buffer: new File(["abc"], "a.txt") });

  it("ignores an accept from a device the file was not meant for", async () => {
    sending("a");
    await app.handleMessage({ type: "accept", _from: "b", tid: "s1" });
    expect(app.state.transfers.get("s1").status).toBe("awaiting");
  });

  it("ignores a decline from a device the file was not meant for", async () => {
    sending("a");
    await app.handleMessage({ type: "decline", _from: "b", tid: "s1" });
    expect(app.state.transfers.get("s1").status).toBe("awaiting");
  });

  it("tells the receiver at once when it accepts an offer that no longer exists", async () => {
    await app.handleMessage({ type: "accept", _from: "b", tid: "gone" });
    expect(sent).toEqual([expect.objectContaining({ type: "decline", _to: "b", tid: "gone", reason: expect.any(String) })]);
  });

  it("drops a download when its own sender says the offer expired", async () => {
    app.state.incoming.set("r1", { meta: { tid: "r1", from: "a" }, pending: [] });
    app.state.transfers.set("r1", { id: "r1", dir: "received", from: "a", status: "receiving" });
    await app.handleMessage({ type: "decline", _from: "b", tid: "r1", reason: "x" });
    expect(app.state.incoming.has("r1")).toBe(true);
    await app.handleMessage({ type: "decline", _from: "a", tid: "r1", reason: "That offer expired" });
    expect(app.state.incoming.has("r1")).toBe(false);
    expect(app.state.transfers.get("r1").status).toBe("failed");
  });
});

describe("quick send to one device", () => {
  it("sends only the dropped files to that device and keeps what was already staged", async () => {
    app.state.devices.set("q", { id: "q", name: "Q", online: true, verified: true });
    app.state.devices.set("r", { id: "r", name: "R", online: true, verified: true });
    const keep = new File(["k"], "keep.txt");
    app.state.selected = [keep];
    await app.sendFilesTo("q", [new File(["abc"], "report.txt")]);
    const offers = sent.filter((m) => m.type === "offer");
    expect(offers).toEqual([expect.objectContaining({ _to: "q", name: "report.txt" })]);
    expect(app.state.selected).toEqual([keep]);
    app.state.selected = [];
  });
});

describe("desktop preferences", () => {
  it("remembers the chosen send target and falls back when it is gone", () => {
    app.state.devices.set("q", { id: "q", name: "Q", online: true, verified: true });
    app.state.devices.set("r", { id: "r", name: "R", online: true, verified: true });
    app.chooseTarget("r");
    app.ui.sendTarget = null;
    expect(app.state.settings.lastTarget).toBe("r");
    expect(app.currentTarget()).toBe("r");
    app.state.devices.delete("r");
    expect(app.currentTarget()).toBe("q");
    app.state.settings.lastTarget = null;
  });

  it("ignores clipboard text from a device the clipboard is not shared with", async () => {
    app.state.devices.set("c", { id: "c", name: "C", online: true, verified: true });
    app.toggleDevicePref("clipOff", "c");
    await app.handleMessage({ type: "clip", _from: "c", iv: "x", ct: "y" });
    expect(app.state.devices.get("c").pendingClip).toBeUndefined();
    app.toggleDevicePref("clipOff", "c");
    expect(app.clipShared("c")).toBe(true);
  });

  it("keeps clipboard history only when it is switched on, merging quick edits", async () => {
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    app.state.network = { id: "n1", code: "ABC", key };
    app.state.clips = [];
    app.setClipLocal("first");
    await new Promise((r) => setTimeout(r, 400));
    expect(app.state.clips).toEqual([]);
    await app.setSetting("clipHistory", true);
    expect(app.state.clips.map((c) => c.text)).toEqual(["first"]);
    app.setClipLocal("first draft");
    await new Promise((r) => setTimeout(r, 400));
    expect(app.state.clips.map((c) => c.text)).toEqual(["first draft"]);
    app.setClipLocal("something else");
    await new Promise((r) => setTimeout(r, 400));
    expect(app.state.clips.map((c) => c.text)).toEqual(["something else", "first draft"]);
    await app.setSetting("clipHistory", false);
    expect(app.state.clips).toEqual([]);
    app.state.network = null;
    app.state.clip = { text: "", ts: 0, fromName: "" };
  });

  it("files a device's downloads under a safe folder name only when asked", () => {
    app.state.devices.set("f", { id: "f", name: "../Bob: phone?. ", online: true, verified: true });
    expect(app.ownFolderFor("f")).toBe("");
    app.toggleDevicePref("ownFolder", "f");
    expect(app.ownFolderFor("f")).toBe("..Bob phone/");
    app.state.devices.get("f").name = "CON";
    expect(app.ownFolderFor("f")).toBe("CON device/");
    app.state.devices.get("f").name = "...";
    expect(app.ownFolderFor("f")).toBe("Device/");
    app.toggleDevicePref("ownFolder", "f");
  });
});
