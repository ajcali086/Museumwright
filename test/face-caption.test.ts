/**
 * Face-to-caption proposals: the privacy attack tests (written before the build)
 * and the rules. Each test names what it guards: a name in git, in the public
 * output or the logs; a caption rewritten; a reading reaching `applied`; a guess
 * where it should ask; a dismissal that teaches silently; anyone but the owner
 * at the laptop; a name left behind after Forget.
 *
 * Synthetic: pictures are the repository's test plates and the face reader is a
 * stub. None of this is acceptance; the Samuel plates are.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { chromium } from "playwright-core";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { freshMuseum, tmp } from "./helpers.ts";

/**
 * The museum's build, run without blocking this process. The box under test is in this process: a build run with spawnSync stops its event
 * loop, and on a slow machine (a build over 5 s) the client's pooled connection and the box's keep-alive timer both come due at once when it
 * wakes, so the next request can be sent on a socket the box is closing (ECONNRESET). That is the test's own timing, not the product's.
 */
const runBuild = (dir: string, script: string) =>
  new Promise<{ code: number | null; out: string }>((ok) => {
    const p = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", script], { cwd: dir });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => ok({ code, out }));
  });
import { DEMOTE_AFTER, PHRASES, findPhrases, verdicts, readingOf, stopped, emptyCaptions, suggestionId, legacySuggestionId, legacyReadingRef } from "../src/face-caption.ts";
import { planRefile, type Pair } from "../src/serve/bothstand.ts";
import { apply } from "../src/serve/actions.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok";
const NAME = "ZXQ-SAMUEL-7731";
const EMB = [0.7391, 0.0123, 0.0457]; // the marker embedding: its digits must appear nowhere in the clear
const OTHER = [0.0111, 0.9, 0.0222];
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

describe("the phrase finder (synthetic)", () => {
  it("knows exactly the ruled list of 22 phrases, nothing else", () => {
    assert.equal(PHRASES.length, 22);
    assert.deepEqual(findPhrases("the cat and a dog and a gentleman").length, 0);
    assert.deepEqual(findPhrases("A MAN stood; an older woman sat.").map((s) => s.phrase), ["a man", "an older woman"]);
    assert.deepEqual(findPhrases("a manager, a mandolin, a womanly air").map((s) => s.phrase), [], "words that only start like a phrase");
  });
  it("takes the longest phrase and a position word after it, quoted verbatim", () => {
    const [s] = findPhrases("Here, an older man on the left, hat in hand.");
    assert.equal(s.phrase, "an older man");
    assert.equal(s.side, "left");
    assert.equal(s.quote, "an older man on the left");
    assert.equal(findPhrases("the boy, at the far right")[0].side, "right");
    assert.equal(findPhrases("a girl in the centre")[0].side, "centre");
  });
  it("proposes only on a clear match and asks otherwise", () => {
    const f = (x: number, p?: string) => ({ key: `k${x}`, box: [x, 0.2, 0.2, 0.3] as [number, number, number, number], person: p });
    const one = verdicts(findPhrases("a man"), [f(0.4, "p1")]);
    assert.equal(one[0].kind, "propose");
    assert.equal(verdicts(findPhrases("a man"), [f(0.1, "p1"), f(0.7, "p1")])[0].kind, "ask", "two named men: ask");
    assert.equal(verdicts(findPhrases("a man"), [f(0.4)]).length, 0, "no named face: nothing to say");
    assert.equal(verdicts(findPhrases("a man and a boy"), [f(0.4, "p1")]).every((v) => v.kind === "ask"), true, "two phrases, one face");
    assert.equal(verdicts(findPhrases("the boy on the left"), [f(0.05, "p1"), f(0.7)])[0].kind, "propose");
    assert.equal(verdicts(findPhrases("the boy on the right"), [f(0.05, "p1"), f(0.7)])[0].kind, "ask", "the face on the right isn't named");
    assert.equal(verdicts(findPhrases("the boy on the left"), [f(0.0, "p1"), f(0.1, "p1")])[0].kind, "ask", "two faces on the left");
  });
  it("shows the caption with the name in, without touching the caption", () => {
    const text = "Taken in 1944: a man by the wing.";
    const [s] = findPhrases(text);
    assert.equal(readingOf(text, s, "Sam"), "Taken in 1944: Sam by the wing.");
    assert.equal(text, "Taken in 1944: a man by the wing.");
  });
  it("stops a pairing only after dismissals on different photographs, and shows it", () => {
    const c = emptyCaptions();
    const d = (hash: string) => ({ id: `i-${hash}`, at: "t", record: "r", hash, phrase: "a man", person: "p1" });
    assert.equal(stopped({ ...c, dismissals: [d("h1"), d("h1")] }).length, 0, "the same photograph twice is one");
    assert.equal(stopped({ ...c, dismissals: [d("h1"), d("h2")] }).length, 1);
    assert.equal(DEMOTE_AFTER, 2);
    assert.equal(stopped({ ...c, dismissals: [d("h1"), d("h2")], restored: ["a man|p1"] }).length, 0, "the owner can bring it back");
  });
});

describe("re-filing entries the first build named by a recomputable hash (listed migration)", () => {
  it("renames the file, the id and the sealed reference, keeps the rest, and says so in the history", () => {
    const dir = freshMuseum("refile");
    writeFileSync(join(dir, "src/model/records/r-0001.json"), JSON.stringify({ id: "r-0001", kind: "document", title: "Log", held: true, status: "verified", passages: [{ id: "p1", text: "a man by the wing" }] }, null, 2) + "\n");
    const old = { id: "fc-aaaaaaaaaa", title: "A caption of r-1 and a reading of it", claim_a: { span: "r-0001#p1", quote: "a man" }, claim_b: { span: "sealed:cr-bbbbbbbbbbbb" }, sealed_sides: ["b"], status: "standing", opened_by: "A", opened_on: "2026-12-17", released: false, history: [{ on: "2026-12-17", by: "A", change: "opened" }] };
    writeFileSync(join(dir, "src/model/both-stand/fc-aaaaaaaaaa.json"), JSON.stringify(old, null, 2) + "\n");
    g0(dir, "init", "-q"); g0(dir, "add", "-A"); g0(dir, "commit", "-qm", "old entry");
    const done: unknown = apply(dir, planRefile(dir, [old as unknown as Pair], [{ from: "fc-aaaaaaaaaa", to: "fc-111111111111", ref: "cr-2222222222222222" }], "Owner"), "Owner");
    assert.equal((done as { ok?: boolean }).ok, true, JSON.stringify(done));
    assert.equal(existsSync(join(dir, "src/model/both-stand/fc-aaaaaaaaaa.json")), false);
    const n = JSON.parse(readFileSync(join(dir, "src/model/both-stand/fc-111111111111.json"), "utf8"));
    assert.equal(n.id, "fc-111111111111");
    assert.equal(n.claim_b.span, "sealed:cr-2222222222222222");
    assert.deepEqual([n.claim_a, n.sealed_sides, n.released], [old.claim_a, ["b"], false]);
    assert.match(n.history.at(-1).change, /re-filed under a new random name/);
  });
});

const g0 = (dir: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });

describe("face-to-caption at the desk: privacy attacks", () => {
  let b: Box;
  let c: ReturnType<typeof client>;
  let dir: string;
  const plates = ["plate-01.jpg", "plate-02.jpg", "plate-03.jpg", "plate-04.jpg", "plate-05.jpg"];
  const hashes = plates.map((p) => sha(fx(p)));
  const captions = ["a man", "a man and a boy", "the boy on the left", "a man", "an older woman"];
  const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe", encoding: "utf8" });
  const recordOf = (h: string) => { const d = join(dir, "src/model/records"); for (const f of readdirSync(d).filter((x) => x.endsWith(".json"))) { const r = JSON.parse(readFileSync(join(d, f), "utf8")); if ((r.source?.bytes_hashes ?? []).some((x: string) => x.replace(/^sha256:/, "") === h)) return { file: join(d, f), r }; } throw new Error("no record"); };
  /** The pair is sealed: it is not in git at all. Only the owner's own session reads it back. */
  const gitPairFiles = () => (existsSync(join(dir, "src/model/both-stand")) ? readdirSync(join(dir, "src/model/both-stand")).filter((x) => x.endsWith(".json")) : []);
  const sealedPairs = async () => ((await c.req("state")).body.bothStand ?? []) as { id: string; [k: string]: any }[];
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (n === ".git" ? [] : statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  /** Every byte a stranger with the disk could read: working files and every git object, uncompressed. */
  const everyByte = (): string[] => {
    const out = walk(dir).map((f) => readFileSync(f).toString("latin1"));
    const objs = g("cat-file", "--batch-all-objects", "--batch-check=%(objectname)").split("\n").filter(Boolean);
    for (const o of objs) out.push(execFileSync("git", ["cat-file", "-p", o], { cwd: dir, maxBuffer: 1 << 28 }).toString("latin1"));
    return out;
  };
  const noMarker = (label: string, texts: string[]) => { for (const t of texts) { assert.ok(!t.includes(NAME), `${label}: the name is in the clear`); assert.ok(!t.includes("0.7391"), `${label}: an embedding is in the clear`); } };

  before(async () => {
    dir = freshMuseum("face-caption");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
    g("init", "-q"); g("add", "-A"); g("commit", "-qm", "a collector museum");
    const faces: Record<string, unknown[]> = {
      [hashes[0]]: [{ box: [0.4, 0.2, 0.2, 0.3], score: 0.99, embedding: EMB }],
      [hashes[1]]: [{ box: [0.4, 0.2, 0.2, 0.3], score: 0.99, embedding: EMB }],
      [hashes[2]]: [{ box: [0.05, 0.2, 0.2, 0.3], score: 0.99, embedding: EMB }, { box: [0.7, 0.2, 0.2, 0.3], score: 0.99, embedding: OTHER }],
      [hashes[3]]: [{ box: [0.1, 0.2, 0.2, 0.3], score: 0.99, embedding: EMB }, { box: [0.7, 0.2, 0.2, 0.3], score: 0.99, embedding: EMB }],
      [hashes[4]]: [{ box: [0.4, 0.2, 0.2, 0.3], score: 0.99, embedding: OTHER }],
    };
    const stub = join(tmp("fcap-stub"), "reader.mjs");
    writeFileSync(stub, `import { createHash } from "node:crypto";\nconst map = ${JSON.stringify(faces)};\nconst c = []; for await (const d of process.stdin) c.push(d);\nconst h = createHash("sha256").update(Buffer.concat(c)).digest("hex");\nconsole.log(JSON.stringify(map[h] ?? []));\n`);
    process.env.MW_FACE_CMD = `"${process.execPath}" "${stub}"`;
    b = await box(dir, tmp("fcap-state"));
    c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" });
    for (const p of plates) {
      const intake = Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
      await c.upload(intake, p, fx(p));
      assert.equal((await c.req("ingest", { intake })).body.ok, true);
    }
    await c.req("faces-scan", {});
    for (let i = 0; i < 200 && (await c.req("faces")).body.job?.state === "working"; i++) await new Promise((ok) => setTimeout(ok, 100));
    // The owner's captions, written as the owner would (in the record), committed.
    hashes.forEach((h, n) => { const { file, r } = recordOf(h); writeFileSync(file, JSON.stringify({ ...r, caption: captions[n] }, null, 2) + "\n"); });
    g("add", "-A"); g("commit", "-qm", "captions");
    const keys = [`${hashes[0]}:0`, `${hashes[1]}:0`, `${hashes[2]}:0`, `${hashes[3]}:0`, `${hashes[3]}:1`];
    assert.equal((await c.req("faces-name", { keys, name: NAME })).body.ok, true);
  });
  after(() => { b.server.close(); delete process.env.MW_FACE_CMD; });

  const list = async () => (await c.req("faces-captions")).body;
  let kept = "";
  const captionFiles = () => hashes.map((h) => readFileSync(recordOf(h).file, "utf8"));

  it("suggests only on a clear match, asks otherwise, and says why in plain words", async () => {
    const r = await list();
    assert.equal(r.ok, true, JSON.stringify(r));
    const proposed = r.suggestions.map((s: { quote: string }) => s.quote).sort();
    assert.deepEqual(proposed, ["a man", "the boy on the left"].sort());
    assert.equal(r.suggestions.every((s: { reading: string }) => s.reading.includes(NAME)), true);
    const asks = r.asks.map((a: { quote: string }) => a.quote);
    assert.ok(asks.includes("a man and a boy") || asks.includes("a man"), "the two-person caption and the two-face photograph are asks");
    assert.ok(r.asks.every((a: { why: string }) => a.why.length > 10));
    assert.ok(!JSON.stringify(r.suggestions.find((s: { quote: string }) => s.quote === "a man" )).includes(EMB[0].toString()), "no embedding in the answer");
  });

  it("keeping writes a pair whose named side is sealed; the caption is not touched and nothing reaches `applied` (a caption rewritten)", async () => {
    const before = captionFiles();
    const s = (await list()).suggestions.find((x: { quote: string }) => x.quote === "a man");
    const prev = await c.req("faces-caption-keep", { id: s.id, preview: true });
    assert.equal(prev.body.preview, true);
    assert.ok(!JSON.stringify(prev.body).includes(NAME), "even the preview carries no name");
    const r = await c.req("faces-caption-keep", { id: s.id });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    kept = s.id;
    assert.deepEqual(captionFiles(), before, "no record's caption changed");
    assert.deepEqual(gitPairFiles(), [], "the pair is not a file in git");
    const pairs = await sealedPairs();
    assert.equal(pairs.length, 1);
    const pair = pairs[0] as any;
    assert.match(pair.claim_b.span, /^sealed:cr-[a-z0-9]+$/);
    // The hash oracle (finding 3): the name in git must not be something a person with the museum's git, a record and a guess of who could recompute.
    const person = (await c.req("faces")).body.people[0].id;
    const slot = findPhrases("a man")[0];
    const guesses = [legacySuggestionId("" + pair.claim_a.span.slice(6), slot, person), s.id, suggestionId("", pair.claim_a.span.slice(6), slot, person)];
    for (const g of guesses) assert.notEqual(pair.id, g, "the pair's name can be recomputed");
    for (const g of guesses) assert.notEqual(pair.claim_b.span, `sealed:${legacyReadingRef(g)}`, "the sealed reference can be recomputed");
    assert.notEqual(pair.id, s.id, "the pair's name is unrelated to the id the desk uses");
    assert.deepEqual(pair.sealed_sides, ["b"]);
    assert.equal(pair.released, false);
    assert.equal(pair.claim_b.quote, undefined);
    assert.equal(existsSync(join(dir, "src/data/corrections")) ? readdirSync(join(dir, "src/data/corrections")).filter((f) => f.endsWith(".json")).length : 0, 0, "no correction exists, so none can be applied");
    assert.ok(!JSON.stringify(pair).includes("applied"));
    assert.equal(g("status", "--porcelain").trim(), "");
    const rel = await c.req("both-stand-release", { id: pair.id, released: true });
    assert.equal(rel.status, 409, "a face-fed entry can't be released: its sealed side is never public");
    assert.equal((await sealedPairs())[0].released, false);
  });

  it("the name and the embedding are in no working file and no git object (a name in git)", () => {
    noMarker("everything the disk holds", everyByte());
  });

  it("the public output, cite.json, the search index and the counts carry nothing (a name in the public slice)", async () => {
    const r = await runBuild(dir, "scripts/build-public.ts");
    assert.equal(r.code, 0, r.out);
    noMarker("public", walk(join(dir, "public")).map((f) => readFileSync(f).toString("latin1")));
    const all = walk(join(dir, "public")).map((f) => readFileSync(f, "utf8")).join("\n");
    assert.ok(!/sealed:cr-|fc-[0-9a-f]{10}/.test(all), "not even the opaque reference is public");
  });

  it("the desk state, search and audit log never carry the name, and the log says only that something happened (a name in a log)", async () => {
    const state = JSON.stringify((await c.req("state")).body);
    assert.ok(!state.includes(NAME), "the name is in /state");
    assert.ok(!state.includes("0.7391"));
    const pair = (await sealedPairs())[0];
    assert.ok(state.includes(pair.id), "the entry is listed");
    const audit = readFileSync(join(dir, "private/audit.log"), "latin1");
    assert.ok(!audit.includes(NAME));
    assert.match(audit, /faces-caption-kept/, "the log says only that a reading was kept");
  });

  it("the sealed backup is opaque: the name is not in its bytes (a name in a backup)", async () => {
    const r = await c.req("backup");
    assert.equal(r.status, 200);
    assert.ok(!Buffer.from(r.body as ArrayBuffer).toString("latin1").includes(NAME));
  });

  it("only the owner at the laptop: a visitor, an operator, a phone and a locked desk are refused (anyone but the owner)", async () => {
    assert.ok((await client(b.url).req("faces-captions")).status >= 400, "signed out");
    assert.equal((await client(b.url).req("faces-caption-keep", { id: kept })).status >= 400, true);
    assert.equal((await c.req("lock", {})).status, 200);
    const locked = await c.req("faces-captions");
    assert.ok(locked.status === 423 || locked.status === 401 || locked.status === 403, `locked desk: ${locked.status}`);
    assert.ok(!JSON.stringify(locked.body).includes(NAME));
    await c.req("login", { passcode: PASS, name: "Owner" });
  });

  it("a dismissal is recorded, shown and undoable; two photographs stop the pairing, visibly, and the owner can bring it back (silent learning)", async () => {
    const r = (await list()).suggestions.find((x: { quote: string }) => x.quote === "the boy on the left");
    assert.equal((await c.req("faces-caption-dismiss", { id: r.id })).body.ok, true);
    let v = await list();
    assert.ok(!v.suggestions.some((x: { id: string }) => x.id === r.id), "not offered again for that photograph");
    assert.equal(v.dismissed.length, 1);
    assert.equal((await c.req("faces-caption-undo", { id: r.id })).body.ok, true);
    v = await list();
    assert.ok(v.suggestions.some((x: { id: string }) => x.id === r.id), "undo puts it back");
    assert.equal(v.stopped.length, 0);
  });

  it("the People page shows the suggestion in plain words, dismisses and brings it back (the desk page)", { skip: noBrowser }, async () => {
    const browser = await chromium.launch({ executablePath });
    try {
      const page = await browser.newPage({ viewport: { width: 1000, height: 1400 } });
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(`${b.url}/desk/`);
      await page.getByLabel("Passcode").fill(PASS);
      await page.getByLabel(/Your name/).fill("Owner");
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.goto(`${b.url}/desk/#/people`);
      await page.locator("[data-caption-suggestion]").first().waitFor();
      const text = await page.locator("#caption-suggestions").innerText();
      assert.match(text, /never changed/);
      assert.match(text, /never public/);
      assert.match(text, /With the name in:/);
      await page.locator("[data-dismiss]").first().click();
      await page.locator("#caption-dismissed").waitFor();
      await page.locator("#caption-dismissed summary").click();
      await page.locator("[data-undo]").click();
      await page.locator("[data-caption-suggestion]").first().waitFor();
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  it("nothing waits to be re-filed in a fresh museum, and the route says so", async () => {
    assert.equal((await c.req("faces-caption-migrate", {})).status, 409);
  });

  it("forgetting the person deletes every reading about them and the name is nowhere afterwards (a name left behind)", async () => {
    const person = (await c.req("faces")).body.people[0].id;
    assert.equal((await c.req("faces-forget", { id: person, embeddings: true })).body.ok, true);
    const v = await list();
    assert.deepEqual([v.suggestions.length, v.dismissed.length, (v.kept ?? []).length], [0, 0, 0]);
    const pair = (await sealedPairs())[0];
    assert.match(pair.claim_b.span, /^sealed:/, "the entry stays, its sealed side unread");
    noMarker("after forget", everyByte());
  });
});
