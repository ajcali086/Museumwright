/** The packaged app's own pieces, from source: where things go, what is flagged, what the log may hold, how a refusal reads. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Plain, boxNameFrom, cloudSyncService, codeOf, makeLog, newer, plainStart } from "../src/app.ts";
import { tmp } from "./helpers.ts";

describe("the packaged app's small decisions", () => {
  it("flags a collection folder that a cloud service keeps copies of, and says which", () => {
    for (const [p, who] of [
      ["C:\\Users\\Angie\\OneDrive\\Documents\\Museumwright Collection", "OneDrive"],
      ["C:\\Users\\Angie\\OneDrive - Contoso\\Documents", "OneDrive"],
      ["/Users/a/Dropbox/Museumwright Collection", "Dropbox"],
      ["/Users/a/Library/Mobile Documents/com~apple~CloudDocs/x", "iCloud Drive"],
      ["/home/a/Google Drive/x", "Google Drive"],
    ] as const) assert.equal(cloudSyncService(p, {}), who, p);
    assert.equal(cloudSyncService("C:\\Users\\Angie\\Documents\\Museumwright Collection", {}), undefined);
    assert.equal(cloudSyncService("/home/a/Documents/Museumwright Collection", {}), undefined);
    assert.equal(cloudSyncService("D:\\Redirected\\Docs", { OneDrive: "D:\\Redirected" }), "OneDrive", "a Documents folder redirected into OneDrive is caught by its environment variable");
  });

  it("names the box after the computer, as a .local name, safely", () => {
    assert.equal(boxNameFrom("Angies-MacBook-Pro.local"), "angies-macbook-pro.local");
    assert.equal(boxNameFrom("DESKTOP ABC_12"), "desktop-abc-12.local");
    assert.equal(boxNameFrom(""), "museum.local");
  });

  it("an update notice is only ever a comparison of version numbers", () => {
    assert.equal(newer("v0.2.0", "0.1.0"), true);
    assert.equal(newer("0.1.0", "0.1.0"), false);
    assert.equal(newer("0.1.0", "0.1.1"), false);
    assert.equal(newer("1.0.0", "0.9.9"), true);
  });

  it("the log keeps event names and codes, and never an error's message (which may hold collection text)", () => {
    const f = join(tmp("applog"), "logs", "museumwright.log");
    const log = makeLog(f);
    log("started", "0.1.0 port 8787");
    log("note", "passcode=hunter2\nsecond line");
    const e = Object.assign(new Error("the field value was ZQCERT7741 and the words MICKEY MANTLE"), { code: "EACCES" });
    log("crash", codeOf(e) ?? "no-code");
    const text = readFileSync(f, "utf8");
    assert.match(text, /crash EACCES/);
    assert.ok(!text.includes("ZQCERT7741") && !text.includes("MANTLE"));
    assert.ok(text.split("\n").every((l) => !l.includes("\r")));
  });

  it("each failure reads in plain words, with what to do and where the log is, and no stack", () => {
    const ctx = { port: 8787, data: "C:\\Users\\Angie\\Documents\\Museumwright Collection", log: "C:\\Users\\Angie\\AppData\\Local\\Museumwright\\logs\\museumwright.log" };
    for (const [code, say] of [["EADDRINUSE", /already using port 8787/], ["EACCES", /won't let Museumwright/], ["EROFS", /read-only/], ["ENOSPC", /disk is full/], ["EBUSY", /locked/]] as const) {
      const msg = plainStart(Object.assign(new Error("x"), { code }), ctx);
      assert.match(msg, say, code);
      assert.ok(msg.includes(ctx.log), code);
      assert.ok(!/\bat \S+:\d+/.test(msg), code);
    }
    assert.match(plainStart(new Plain("Another copy is starting."), ctx), /Another copy is starting\./);
    assert.match(plainStart(new Error("something odd"), ctx), /Nothing in your collection was changed/);
  });
});
