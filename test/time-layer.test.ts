/**
 * The time layer (Both Stand v2, step 5). Each test names what it guards:
 * a date rewritten into a tidier form, a guessed reading of an unreadable date,
 * "about" quietly widened, a belief date leaking to visitors, a bad date
 * passing the museum's own check.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { earliestOf, readWhen } from "../src/when.ts";
import { box, client, type Box } from "./admin/box.ts";
import { run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
process.env.MW_NOW = "2026-12-17T12:00:00Z";
const PASS = "owner passcode ok";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");

describe("the date reader", () => {
  it("the desk's reader and the museum's own copy are the same file (the check and the desk reading a date differently)", () => {
    assert.equal(readFileSync(new URL("../src/when.ts", import.meta.url), "utf8"), readFileSync(new URL("../structure/scripts/lib/when.ts", import.meta.url), "utf8"));
  });
  const ok = (t: string) => { const r = readWhen(t); assert.ok(r.ok, `${t}: ${r.ok ? "" : r.why}`); return r as Extract<typeof r, { ok: true }>; };
  it("reads a year, a year and month, a full date, a range and an 'about' prefix", () => {
    assert.deepEqual([ok("1890").kind, ok("1890").earliest, ok("1890").latest], ["year", "1890-01-01", "1890-12-31"]);
    assert.deepEqual([ok("1890-05").kind, ok("May 1890").earliest, ok("May 1890").latest], ["month", "1890-05-01", "1890-05-31"]);
    assert.deepEqual([ok("1890-05-14").kind, ok("14 May 1890").earliest, ok("May 14, 1890").earliest], ["day", "1890-05-14", "1890-05-14"]);
    assert.deepEqual([ok("1890-1895").kind, ok("1890 to 1895").latest, ok("May 1890 - June 1891").earliest], ["range", "1895-12-31", "1890-05-01"]);
    for (const a of ["about 1890", "c. 1890", "circa 1890", "ca 1890"]) assert.equal(ok(a).about, true, a);
    assert.equal(ok("about 1890-1895").kind, "range");
  });
  it("keeps the words exactly as written, never normalised (a date rewritten into a tidier form)", () => {
    for (const t of ["about 1890", "  May 14, 1890 ", "1890 to 1895", "c.1890", "CIRCA 1890"]) assert.equal(ok(t).text, t);
  });
  it("'about' adds no margin and invents nothing: it sorts at the start of the period named", () => {
    assert.equal(earliestOf("about 1890"), "1890-01-01");
    assert.equal(earliestOf("about May 1890"), "1890-05-01");
  });
  it("sorts by the earliest defensible point; a missing or unreadable date sorts last", () => {
    const order = ["1900", "about 1850", "May 1890", "1890-1895", undefined, "garbled"].sort((a, b) => earliestOf(a).localeCompare(earliestOf(b)));
    assert.deepEqual(order.slice(0, 4), ["about 1850", "1890-1895", "May 1890", "1900"]);
  });
  it("refuses what it does not read, plainly, without guessing", () => {
    for (const t of ["", "last spring", "1890-13", "1890-02-30", "1895-1890", "spring 1890", "18900"]) {
      const r = readWhen(t);
      assert.equal(r.ok, false, t);
    }
    assert.match((readWhen("last spring") as { why: string }).why, /Use a year/);
  });
});

describe("the time layer in a museum", () => {
  let b: Box;
  let dir: string;
  let o: ReturnType<typeof client>;
  before(async () => {
    const root = tmp("time-layer");
    b = await box(join(root, "museum"), join(root, "state"));
    o = client(b.url);
    await o.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" });
    await o.req("create", { mode: "new", name: "Time Museum" });
    dir = join(root, "museum");
    write(dir, "src/model/records/r-0001.json", { id: "r-0001", kind: "document", title: "Log", held: true, status: "verified", passages: [{ id: "p1", text: "The crew flew to Chemnitz." }] });
    write(dir, "src/model/records/r-0002.json", { id: "r-0002", kind: "document", title: "Note", held: true, status: "verified", passages: [{ id: "p1", text: "A crew at Dresden." }] });
    write(dir, "src/model/both-stand/bs-1.json", { id: "bs-1", title: "Where", claim_a: { span: "r-0001#p1", quote: "Chemnitz" }, claim_b: { span: "r-0002#p1", quote: "Dresden" }, status: "standing", opened_by: "Andrew", opened_on: "2026-12-16", released: true });
    execFileSync("git", ["add", "-A"], { cwd: dir });
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "fixture"], { cwd: dir });
  });
  after(() => b?.server.close());

  const believed = (when: string, side = "a", confirm = true) => o.req("both-stand-believed", { id: "bs-1", side, when, ...(confirm ? { confirm: true } : { preview: true }) });
  const file = () => JSON.parse(readFileSync(join(dir, "src/model/both-stand/bs-1.json"), "utf8"));

  it("an unreadable date is refused and nothing is written (a guessed reading)", async () => {
    const r = await believed("last spring");
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.equal(file().believed_a, undefined);
  });
  it("the owner's words are stored exactly, with a history row; empty clears it", async () => {
    const r = await believed("about 1890, maybe");
    assert.equal(r.status, 422, "'maybe' is not a form we read");
    const ok = await believed("c.1890-1895");
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(file().believed_a, "c.1890-1895");
    assert.match(file().history.at(-1).change, /date believed set for the first side: c\.1890-1895/);
    await believed("May 14, 1890", "b");
    assert.equal(file().believed_b, "May 14, 1890");
    const cleared = await believed("", "a");
    assert.equal(cleared.status, 200);
    assert.equal(file().believed_a, undefined);
  });
  it("the agenda shows the words as written and an earliest point for ordering", async () => {
    const r = await o.req("both-stand-agenda");
    const row = r.body.pairs[0];
    assert.equal(row.believed.b, "May 14, 1890");
    assert.equal(row.believed.earliest, "1890-05-14");
  });
  it("the museum's own check refuses a belief date it cannot read (a bad date passing the check)", () => {
    const f = file();
    write(dir, "src/model/both-stand/bs-1.json", { ...f, believed_a: "someday" });
    const r = run(dir, "scripts/check-model.ts");
    assert.notEqual(r.code, 0);
    assert.match(r.out, /believed_a "someday" is not a date form/);
    write(dir, "src/model/both-stand/bs-1.json", f);
  });
  it("a belief date never reaches the public output (a belief date leaking to visitors)", () => {
    write(dir, "src/model/both-stand/bs-1.json", { ...file(), believed_a: "BELIEF-MARK 1890", believed_b: "1891" });
    const r = run(dir, "scripts/build-public.ts");
    assert.equal(r.code, 0, r.out);
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : /\.(json|html|js|txt|xml)$/.test(f) ? [readFileSync(join(d, f), "utf8")] : []));
    const all = walk(join(dir, "public")).join("\n");
    assert.ok(all.includes("Chemnitz") || all.includes("Where"), "the released pair still publishes");
    assert.ok(!all.includes("BELIEF-MARK") && !/believed_/.test(all));
  });
});
