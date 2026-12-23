/**
 * The box's hand-written page check and the sealed words (S2, ruled by Andrew, 2026-12-21; the designers' shape).
 *
 * The finding: the box judged a page put by hand into public/ against what is committed only, so a page quoting the words read off a
 * private item's photograph (sealed OCR), or naming a person matched in the photographs (sealed face names), was served to anyone.
 * Now: while the box is unlocked (an owner signed in with the passcode) the check uses the sealed words too. While it is locked it can't
 * read them, so it serves a hand-written page only if it judged that very page clean against them while unlocked and nothing has changed
 * since; any other hand-written page answers 404, the same as a missing one. The verdicts are dropped when the sealed words change.
 * Each attack is named. Data: SYNTHETIC (made-up names, words and values).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { writeState } from "../src/faces.ts";
import { museumIndex } from "../src/notegate.ts";
import { overlaps } from "../src/notescan.ts";
import { sealOcr } from "../src/ocrstore.ts";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const OCR = "Certificate number ZR4418 issued to the bearer at the Pellingham assay office on the ninth of March.";
const LATER = "Deed of gift signed by Orrin Vaskel at the Thornbury chapel on the eleventh of April.";
const FACE = "Thaddeus Wrenfield";
const IDLE = 700;
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("S2: the box's hand-written page check uses the sealed words, and fails closed while locked", () => {
  let dir: string;
  let state: string;
  let b: Box;
  const boxes: Box[] = [];
  const status = async (page: string) => (await fetch(`${b.url}/${page}`)).status;
  const page = (name: string, html: string) => writeFileSync(join(dir, "public", name), html);
  const signIn = async () => {
    const owner = client(b.url);
    assert.equal((await owner.req("login", { passcode: OWNER, name: "Owner" })).status, 200);
    return owner;
  };
  /** Restart the box on the same museum and state: no one is signed in, so it is locked, and it remembers no verdicts. */
  const restart = async () => {
    b.server.close();
    b = await box(dir, state, { idleMs: IDLE });
    boxes.push(b);
  };

  before(async () => {
    dir = freshMuseum("notes-s2");
    write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Mill ledger", passages: [{ id: "p1", text: "Wages paid in 1931." }] });
    write(dir, "src/model/records/r-0003.json", { id: "r-0003", kind: "object", title: "Assay slab", credit: "", rights_holder: "unknown", held: false, status: "not-held", visibility: "private", source: { file: "slab.jpg", input_hash: "aa11", bytes_hashes: ["aa11"], extracted_at: "2026-12-01T00:00:00Z" } });
    const seq = JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8"));
    write(dir, "meta/sequences.json", { ...seq, record: { ...seq.record, next: 4 }, claims: { ...seq.claims, aa11: "r-0003" } });
    mkdirSync(join(dir, "public"), { recursive: true });
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    state = tmp("notes-s2-state");
    b = await box(dir, state, { idleMs: IDLE });
    boxes.push(b);
    const owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    sealOcr(dir, "aa11", "ocr", OCR);
    writeState(dir, { v: 1, threshold: 0.5, people: [{ id: "p-1", name: FACE }], assigned: {}, apart: [], dismissed: [], decisions: [], tunedAt: 0, log: [] });
    page("ocr-page.html", `<p>Our slab: certificate number ZR4418 issued to the bearer at the Pellingham assay office.</p>`);
    page("face-page.html", `<p>A visit from ${FACE}, remembered.</p>`);
    page("about.html", "<p>About the mill and its wages.</p>");
    page("later.html", "<p>The deed of gift signed by Orrin Vaskel at the Thornbury chapel.</p>");
  });
  after(() => { for (const x of boxes) x.server.close(); });

  it("control: the pages name nothing committed, so the old check (committed words only) would serve them", () => {
    const committed = museumIndex(dir);
    for (const f of ["ocr-page.html", "face-page.html", "about.html", "later.html"]) assert.equal(overlaps(readFileSync(join(dir, "public", f), "utf8"), committed), false, f);
  });

  it("attack (unlocked): a hand-written page quoting a private item's sealed OCR, or naming a person matched in the photographs, answers 404; a clean one is served", async () => {
    await signIn();
    assert.equal(await status("ocr-page.html"), 404, "the sealed OCR is in the check");
    assert.equal(await status("face-page.html"), 404, "the sealed face names are in the check");
    assert.equal(await status("about.html"), 200);
    assert.equal(await status("later.html"), 200, "not sealed yet");
    const body = await (await fetch(`${b.url}/ocr-page.html`)).text();
    assert.ok(!/ZR4418|Pellingham|Wrenfield/.test(body), "the 404 says nothing of what matched");
  });

  it("attack (unlocked): when the sealed words change, the cache is dropped and the page is judged again", async () => {
    sealOcr(dir, "aa11", "ocr", LATER);
    await sleep(1100); // the check looks again at most once a second (at once after a desk write)
    await signIn(); // still unlocked (the short idle limit here would otherwise have locked it)
    assert.equal(await status("later.html"), 404, "judged against the new sealed words");
    assert.equal(await status("about.html"), 200);
  });

  it("attack (locked, after a restart): no hand-written page is served that the box can't check against the sealed words: the same 404", async () => {
    await restart();
    for (const f of ["about.html", "ocr-page.html", "face-page.html", "later.html"]) assert.equal(await status(f), 404, f);
    const missing = await fetch(`${b.url}/no-such-page.html`);
    const locked = await fetch(`${b.url}/about.html`);
    assert.deepEqual([locked.status, await locked.text()], [missing.status, await missing.text()], "a locked page answers as a missing one");
  });

  it("control (locked, after an unlocked check): a page judged clean against the sealed words, unchanged since, is still served; one that wasn't is not", async () => {
    await signIn();
    assert.equal(await status("about.html"), 200);
    await sleep(IDLE + 300); // the owner's sign-in goes idle: the box is locked
    assert.equal(await status("about.html"), 200, "judged clean with the sealed words, and nothing has changed");
    assert.equal(await status("ocr-page.html"), 404);
    assert.equal(await status("face-page.html"), 404);
  });

  it("attack (locked): a page edited while locked, even to clean words, is not served until the box can check it", async () => {
    page("about.html", "<p>About the mill, its wages and its race.</p>");
    assert.equal(await status("about.html"), 404);
    await signIn();
    assert.equal(await status("about.html"), 200, "checked again once unlocked");
  });

  it("attack (locked): when the sealed files change while locked, what was judged before is dropped", async () => {
    await sleep(IDLE + 300);
    assert.equal(await status("about.html"), 200, "still judged clean");
    sealOcr(dir, "aa11", "ocr", "The mill race wages ledger for the year, its wages and its race, entered by the clerk.");
    await sleep(1100);
    assert.equal(await status("about.html"), 404, "the sealed words changed, so the old verdict no longer stands");
  });
});
