/** The Chief's queries on #133 and #134: a retired list that isn't there, and IDs run into letters, in other scripts' figures, or with tags in them. Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { committedHidden, noteIndex, overlaps, scanFile, wordsCleared } from "../src/notescan.ts";
import { pushBreaches } from "../src/pushcheck.ts";
import { shareableArchive } from "../src/serve/shareable.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

const v = { kind: "document", rights_holder: "unknown", held: true, status: "verified", credit: "" };
const rec = (id: string, more = {}) => ({ ...v, id, title: `Shown ${id.slice(2)}`, passages: [{ id: "p1", text: "Plain." }], ...more });
const idx = noteIndex(committedHidden([rec("r-0001"), rec("r-1200"), rec("r-0002", { title: "Velloran", visibility: "private" })], { gone: ["r-0400", "r-gegangen"] }));
const page = (t: string) => scanFile("a.html", t.length, () => new TextEncoder().encode(t), idx);
const ARABIC = "\u0660\u0660\u0660\u0662", PERSIAN = "\u06f0\u06f4\u06f0\u06f0", DEVANAGARI = "\u0966\u0966\u0966\u0968";

describe("IDs written so as to pass", () => {
  const ways = ["xr-0002", "xr-0400", "XR_0002", "copyr-0002", "x r-0002", "xr-00 02", "xr-9999", "seer-0400.", "2026r-0400.jpg", "seer-0002", "1923r-0002", `r-${ARABIC}`, `r-${PERSIAN}`, `r ${DEVANAGARI}`, `r-00${ARABIC.slice(2)}`, "r-<b>0002</b>", "r-00<i>02</i>", "<b>r</b>-0400", "r-&lt;b&gt;0002&lt;/b&gt;", "r-&#60;b&#62;0002", "r-&#x3C;b class=&quot;x&quot;&#x3E;0400", "r-gegan<b>gen</b>"];
  it("attack: none passes in a note, or in any other word a row is published with", () => {
    for (const w of ways) {
      assert.ok(overlaps(`See ${w} here`, idx), w);
      assert.ok(!wordsCleared("record", rec("r-0001", { caption: `See ${w} here` }), idx), w);
    }
  });
  it("attack: nor one kept back or retired, on a hand-written page", () => {
    for (const w of ways.filter((x) => x !== "xr-9999")) assert.equal(page(`<p>See ${w} here</p>`), "mentions", w);
  });
  it("control: a shown ID written those ways, and words and years that only look like one", () => {
    for (const w of ["xr-0001", `r-\u0660\u0660\u0660\u0661`, "r-<b>0001</b>", "xr-1200", "Letter-1923", "December-12-1912", "summer-1944", "after-1945", "a paper-12", "over 100", "Year 0", "\u0661\u0669\u0662\u0663", "<b>1923</b>", "number 1234"]) {
      assert.ok(!overlaps(`See ${w} here`, idx), w);
      assert.equal(page(`<p>See ${w} here</p>`), "clean", w);
    }
  });
  it("attack: a private number in another script's figures", () => {
    const i = noteIndex(committedHidden([rec("r-0001"), rec("r-0002", { title: "4418", visibility: "private" })]));
    assert.ok(overlaps("Stamped \u0664\u0664\u0661\u0668 inside", i) && !overlaps("Stamped \u0664\u0664\u0661\u0669 inside", i));
  });
});

describe("a museum whose list of retired IDs isn't there", () => {
  const at = (dir: string) => join(dir, "meta/tombstones.json");
  const lost: [string, (dir: string) => void][] = [["missing", () => {}], ["a link to nowhere", (d) => symlinkSync("gone.json", at(d))], ["not a list", (d) => writeFileSync(at(d), "{}")], ["cut short", (d) => writeFileSync(at(d), "[")]];
  for (const [what, lose] of lost)
    it(`attack: ${what}: nothing is built, pushed or copied`, () => {
      const dir = freshMuseum("no-list"), git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, encoding: "utf8", stdio: "pipe" });
      writeFileSync(join(dir, "src/model/records/r-0001.json"), JSON.stringify(rec("r-0001", { caption: "Beside r-gegangen." })));
      assert.ok(JSON.parse(readFileSync(at(dir), "utf8")).length === 0);
      git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "x");
      assert.equal(run(dir, "scripts/build-public.ts").code, 0, "control");
      assert.ok(Array.isArray(pushBreaches(dir, git("rev-parse", "HEAD").trim(), undefined, tmp("no-list-push"))), "control");
      rmSync(at(dir)); lose(dir); git("add", "-A"); git("commit", "-qm", "y");
      const b = run(dir, "scripts/build-public.ts");
      assert.notEqual(b.code, 0);
      assert.notEqual(run(dir, "scripts/check-model.ts").code, 0);
      assert.throws(() => pushBreaches(dir, git("rev-parse", "HEAD").trim(), undefined, tmp("no-list-push")), /retired IDs/);
      assert.throws(() => shareableArchive(dir, (to) => { execFileSync("cp", ["-r", ...["src", "meta", "packs"].map((x) => join(dir, x)), to]); }), /retired IDs|links where/);
    });
});
