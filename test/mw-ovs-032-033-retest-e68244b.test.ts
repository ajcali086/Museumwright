import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, type Box } from "./admin/box.ts";
import { freshMuseum, mw, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const SECRET = "Zebulon Quarrytown";
const OUTSIDE = "OUTSIDE-THE-MUSEUM-7781";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const get = (b: Box, path: string) =>
  new Promise<{ status: number; text: string }>((ok, fail) => {
    const u = new URL(b.url);
    const r = request({ host: "127.0.0.1", port: u.port, path, headers: { host: `127.0.0.1:${u.port}` } }, (res) => {
      let t = "";
      res.on("data", (c) => (t += c));
      res.on("end", () => ok({ status: res.statusCode ?? 0, text: t }));
    });
    r.on("error", fail);
    r.end();
  });

describe("MW-OVS-032 a folder's index.html that is a link", () => {
  let b: Box;
  before(async () => {
    const dir = freshMuseum("ovs032");
    const outside = join(tmp("ovs032-outside"), "secret.txt");
    writeFileSync(outside, `${OUTSIDE}\n`);
    write(dir, "src/model/records/r-0002.json", { rights_holder: "unknown", held: true, credit: "", status: "unverified", id: "r-0002", kind: "document", title: "Diary", media: ["media/uploads/r-0002.txt"], passages: [{ id: "p1", text: `Uncle ${SECRET} hid the deed in 1941.` }] });
    writeFileSync(join(dir, "media/uploads/r-0002.txt"), `Uncle ${SECRET} hid the deed in 1941.\n`);
    mkdirSync(join(dir, "public/about"), { recursive: true });
    symlinkSync("../../media/uploads/r-0002.txt", join(dir, "public/about/index.html"));
    mkdirSync(join(dir, "public/notes"), { recursive: true });
    symlinkSync(outside, join(dir, "public/notes/index.html"));
    run(dir, "scripts/build-public.ts");
    b = await box(dir, tmp("ovs032-state"));
  });
  after(() => b?.server.close());
  it("asking for the folder does not serve a hidden record's file", async () => {
    for (const p of ["/about/", "/about"]) {
      const r = await get(b, p);
      assert.ok(!(r.status === 200 && r.text.includes(SECRET)), `${p} answered ${r.status} with the diary's words`);
    }
  });
  it("asking for the folder does not serve a file from outside the museum", async () => {
    const r = await get(b, "/notes/");
    assert.ok(!(r.status === 200 && r.text.includes(OUTSIDE)), `/notes/ answered ${r.status} with a file from outside the museum`);
  });
});

describe("MW-OVS-033 what a drive or a folder keeps on its own", () => {
  it("files in a drive's $RECYCLE.BIN are not taken in, and Icon\\r adds no skip record", async () => {
    const dir = freshMuseum("ovs033");
    const src = tmp("ovs033-drive");
    writeFileSync(join(src, "letter.txt"), "A real letter.\n");
    mkdirSync(join(src, "$RECYCLE.BIN/S-1-5-21-1"), { recursive: true });
    writeFileSync(join(src, "$RECYCLE.BIN/S-1-5-21-1/$RABC123.txt"), "A FILE THE OWNER DELETED.\n");
    writeFileSync(join(src, "$RECYCLE.BIN/S-1-5-21-1/desktop.ini"), "[.ShellClassInfo]\n");
    writeFileSync(join(src, "Icon\r"), "");
    const r = await mw(["add", src], {}, dir);
    assert.equal(r.code, 0, r.out);
    const recs = readdirSync(join(dir, "src/model/records")).filter((f) => f.endsWith(".json")).map((f) => readFileSync(join(dir, "src/model/records", f), "utf8"));
    assert.ok(!recs.some((t) => t.includes("A FILE THE OWNER DELETED")), "a deleted file from $RECYCLE.BIN became a record");
    assert.equal(recs.length, 1, `expected one record (the letter); got: ${recs.map((t) => JSON.parse(t).title).join(" ; ")}`);
  });
});
