import { describe, it, expect } from "vitest";
import { codeFromScan, cameraAvailable } from "../src/scan.js";
import { SITE_URL } from "../src/config.js";

describe("codeFromScan", () => {
  it("reads the code out of the pairing link the QR encodes", () => {
    expect(codeFromScan(SITE_URL + "/?join=Z6UXYR")).toBe("Z6UXYR");
    expect(codeFromScan(SITE_URL + "/#?join=Z6UXYR")).toBe("Z6UXYR");
  });
  it("accepts a bare code, normalising case and whitespace", () => {
    expect(codeFromScan("ab2cd3")).toBe("AB2CD3");
    expect(codeFromScan("  AB2CD3\n")).toBe("AB2CD3");
  });
  it("finds join among other query parameters", () => {
    expect(codeFromScan("https://x.test/?utm=1&join=QWERTY&z=2")).toBe("QWERTY");
  });
  it("rejects anything that is not a pairing code", () => {
    for (const bad of ["", null, undefined, "https://example.com", "ABC12", "ABC1234",
                       "https://x.test/?join=ABC12", "https://x.test/?join=ABCDEFG", "hello world"]) {
      expect(codeFromScan(bad), String(bad)).toBeNull();
    }
  });
});

describe("cameraAvailable", () => {
  it("is false where there is no camera API (so the scan button stays hidden)", () => {
    expect(cameraAvailable()).toBe(false);
  });
});
