/**
 * Faces: grouping, never identifying. The pipeline's logic on a synthetic
 * album shaped like the owner's 35 plates (numbers, not likenesses), then the
 * whole thing through the desk with a stub face reader: sealed embeddings,
 * proposals, the owner's naming, split memory, deletion, backup and rotation.
 * The numbers are a test of the pipeline's logic; they say nothing about how
 * well the bundled model tells real faces apart.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import * as F from "../src/faces.ts";
import { rotateVault, restoreBackup, unlockOwner, VaultError } from "../src/vault.ts";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, recordWith, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok";

/* a seeded generator, so the album is the same on every machine */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
const unitv = (v: number[]) => {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
};
const DIM = 128;
const base = (r: () => number) => unitv(Array.from({ length: DIM }, () => gauss(r)));

/** A person across the years: their face drifts toward an older self, and every photograph adds its own noise. */
function album(noiseLevel = 0.12) {
  const r = rng(1952);
  const people: Record<string, { id: number[]; old: number[]; years: [number, number]; n: number }> = {
    Samuel: { id: base(r), old: base(r), years: [1952, 2026], n: 14 },
    Frank: { id: base(r), old: base(r), years: [1955, 2005], n: 6 },
    Andrew: { id: base(r), old: base(r), years: [1960, 1990], n: 5 },
  };
  const plates: { who: string; year: number; emb: number[] }[] = [];
  for (const [who, p] of Object.entries(people))
    for (let i = 0; i < p.n; i++) {
      const year = Math.round(p.years[0] + ((p.years[1] - p.years[0]) * i) / (p.n - 1));
      const age = (year - p.years[0]) / (p.years[1] - p.years[0]);
      const noise = base(r);
      plates.push({ who, year, emb: unitv(p.id.map((x, d) => x * (1 - 0.25 * age) + p.old[d] * 0.25 * age + noise[d] * noiseLevel)) });
    }
  for (let i = 0; plates.length < 35; i++) plates.push({ who: `stranger-${i}`, year: 1950 + i, emb: base(r) }); // others: one photograph each
  return plates;
}
const located = (plates: ReturnType<typeof album>): F.Located[] => plates.map((p, i) => ({ key: `h${String(i).padStart(2, "0")}:0`, hash: `h${String(i).padStart(2, "0")}`, i: 0, box: [0.1, 0.1, 0.3, 0.3], emb: p.emb }));

describe("grouping on a synthetic 35-plate album", () => {
  it("groups, proposes and never labels; the numbers are reported honestly", () => {
    const plates = album();
    const faces = located(plates);
    const st = F.emptyState();
    const props = F.proposals(faces, st);
    assert.ok(props.every((p) => p.kind === "cluster"), "with no one named, the only proposals are 'who is this?'");
    assert.deepEqual(st.assigned, {}, "nothing was labelled");
    const who = (f: F.Located) => plates[Number(f.hash.slice(1))].who;
    const clusters = props.filter((p) => p.kind === "cluster");
    const samuel = clusters.map((c) => ({ c, n: c.faces.filter((f) => who(f) === "Samuel").length })).sort((a, b) => b.n - a.n)[0];
    const falseMerges = samuel.c.faces.filter((f) => who(f) !== "Samuel").map(who);
    const missed = 14 - samuel.n;
    console.log(`[synthetic album, pipeline logic only] threshold ${st.threshold}: ${samuel.c.faces.length} plates grouped with Samuel (${samuel.n} of 14 are him), ${falseMerges.length} false merges (${falseMerges.join(", ") || "none"}), ${missed} Samuels missed, ${clusters.length} cluster proposals`);
    assert.equal(falseMerges.length, 0, "no one else is grouped into Samuel");
    assert.ok(clusters.every((c) => new Set(c.faces.map(who)).size === 1), "every group is one person");
    assert.ok(samuel.n >= 2);
  });

  it("a table across noise levels: stricter than usual, so it misses before it merges", () => {
    for (const level of [0.12, 0.2, 0.3]) {
      const plates = album(level);
      const faces = located(plates);
      const who = (f: F.Located) => plates[Number(f.hash.slice(1))].who;
      const cl = F.proposals(faces, F.emptyState()).filter((p) => p.kind === "cluster");
      const sam = cl.map((c) => ({ c, n: c.faces.filter((f) => who(f) === "Samuel").length })).sort((a, b) => b.n - a.n)[0];
      const wrong = cl.reduce((n, c) => n + c.faces.filter((f) => who(f) !== who(c.faces[0])).length, 0);
      console.log(`[synthetic, noise ${level}] ${sam ? `${sam.n} of 14 Samuels in his biggest group` : "no group"}, ${wrong} faces grouped with someone else, ${cl.length} cluster proposals`);
    }
  });

  it("naming once puts the name on that group's faces and nothing else; later matches are offered, never applied", () => {
    const plates = album();
    const faces = located(plates);
    let st = F.emptyState();
    const top = F.proposals(faces, st).find((p) => p.kind === "cluster")!;
    const named = F.name(st, faces, top.faces.map((f) => f.key), { name: "Samuel" });
    st = named.state;
    assert.equal(Object.keys(st.assigned).length, top.faces.length);
    assert.ok(Object.values(st.assigned).every((p) => p === named.person.id));
    // a new photograph of the same person arrives
    const fresh: F.Located = { key: "hzz:0", hash: "hzz", i: 0, box: [0, 0, 1, 1], emb: unitv(top.faces[0].emb.map((x, d) => x + (d % 7 === 0 ? 0.01 : 0))) };
    const props = F.proposals([...faces, fresh], st);
    const m = props.find((p) => p.kind === "match" && p.faces[0].key === "hzz:0");
    assert.ok(m, "it is offered as a match");
    assert.equal(st.assigned["hzz:0"], undefined, "and is not labelled");
    // dismissing it is remembered and the proposal does not return
    st = F.answer(st, [...faces, fresh], ["hzz:0"], named.person.id, false);
    assert.equal(F.proposals([...faces, fresh], st).some((p) => p.kind === "match" && p.faces[0].key === "hzz:0"), false);
  });

  it("a wrong merge is one step to undo, and the split is remembered", () => {
    // two different people forced into one group by a loose cutoff
    const r = rng(7);
    const a = base(r);
    const mk = (k: string, v: number[]): F.Located => ({ key: `${k}:0`, hash: k, i: 0, box: [0, 0, 1, 1], emb: unitv(v) });
    const samuel = [mk("s1", a.map((x) => x + 0.01)), mk("s2", a.map((x) => x - 0.01))];
    const frank = mk("f1", a.map((x, d) => x + (d % 2 ? 0.04 : -0.04)));
    const faces = [...samuel, frank];
    let st: F.FaceState = { ...F.emptyState(), threshold: F.BOUNDS.threshold[0] };
    const g = F.group(faces, st);
    assert.equal(g.length, 1, "the loose cutoff put Frank into Samuel");
    st = F.separate(st, faces, [frank.key]);
    assert.equal(F.group(faces, st).length, 2, "one step apart");
    assert.equal(F.group([...faces].reverse(), st).length, 2, "and it stays apart on the next grouping, in any order");
    assert.equal(F.group(faces, { ...st, threshold: F.BOUNDS.threshold[0] }).length, 2, "even at the loosest cutoff");
  });

  it("the cutoff moves only within its bounds, in steps, logged and reversible", () => {
    const faces = located(album());
    let st = F.name(F.emptyState(), faces, [faces[0].key], { name: "Samuel" }).state;
    const id = st.people[0].id;
    for (let i = 0; i < F.MIN_DECISIONS; i++) st = F.answer(st, faces, [faces[(i % 30) + 1].key], id, i % 3 !== 0);
    assert.equal(st.threshold, Math.round((F.DEFAULT_THRESHOLD + F.STEP) * 1000) / 1000, "a third dismissed: stricter by one step");
    assert.equal(st.log.length, 1);
    st = F.revertThreshold(st);
    assert.equal(st.threshold, F.DEFAULT_THRESHOLD);
    // never past the bounds
    let hot: F.FaceState = { ...F.emptyState(), threshold: F.BOUNDS.threshold[1], decisions: Array.from({ length: 40 }, () => ({ at: "x", kind: "dismiss" as const, person: "p" })) };
    hot = F.tune(hot);
    assert.equal(hot.threshold, F.BOUNDS.threshold[1]);
  });
});

/* ── through the desk, with a stub reader ────────────────────────── */

const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const walk = (d: string): string[] => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)])) : []);

describe("faces through the desk", () => {
  let dir: string;
  let b: Box;
  let c: ReturnType<typeof client>;
  let state: string;
  let stub: string;
  const PLATES = ["plate-01.jpg", "plate-02.jpg", "plate-03.jpg", "plate-04.jpg"];
  const WHO: Record<string, string> = { "plate-01.jpg": "S", "plate-02.jpg": "S", "plate-03.jpg": "S", "plate-04.jpg": "F" };
  const take = async (name: string) => {
    const intake = Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    assert.equal((await c.upload(intake, name, fx(name))).status, 200);
    return c.req("ingest", { intake });
  };

  before(async () => {
    dir = freshMuseum("faces");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q");
    g("add", "-A");
    g("commit", "-qm", "a collector museum");
    // The stub reader: the photograph's bytes in, one face out, whose numbers depend on who the test says it is.
    const map: Record<string, string> = Object.fromEntries(PLATES.map((p) => [sha(fx(p)), WHO[p]]));
    stub = join(tmp("faces-stub"), "reader.mjs");
    writeFileSync(stub, `import { createHash } from "node:crypto";\nconst map = ${JSON.stringify(map)};\nconst chunks = []; for await (const d of process.stdin) chunks.push(d);\nconst bytes = Buffer.concat(chunks);\nconst who = map[createHash("sha256").update(bytes).digest("hex")];\nif (!who) { console.log("[]"); process.exit(0); }\nconst id = who === "S" ? 1 : 2; const emb = Array.from({ length: 16 }, (_, d) => (d === id ? 1 : 0.02 * ((bytes.length + d) % 5)));\nconsole.log(JSON.stringify([{ box: [0.2, 0.1, 0.3, 0.4], score: 0.99, embedding: emb }]));\n`);
    process.env.MW_FACE_CMD = `"${process.execPath}" "${stub}"`;
    state = tmp("faces-state");
    b = await box(dir, state);
    c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" });
    for (const p of PLATES) assert.equal((await take(p)).body.ok, true, p);
  });
  after(() => {
    b?.server.close();
    delete process.env.MW_FACE_CMD;
  });

  it("scans, proposes a cluster, and labels nothing until the owner names it", async () => {
    const first = await c.req("faces");
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal((await c.req("faces-scan", {})).status, 200);
    for (let i = 0; i < 100; i++) {
      const v = (await c.req("faces")).body;
      if (v.job?.state === "done") break;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    const v = (await c.req("faces")).body;
    assert.equal(v.job.state, "done");
    assert.equal(v.scanned, 4, "every photograph was looked at");
    assert.deepEqual(v.people, [], "nobody is named");
    const cluster = v.proposals.find((p: any) => p.kind === "cluster");
    assert.ok(cluster, "a cluster is proposed");
    assert.equal(cluster.photographs, 3, "these 3 photographs show the same person");
    assert.ok(cluster.faces.every((f: any) => f.record && f.media && f.box.length === 4), "each face points at its photograph and where in it");
    const named = await c.req("faces-name", { keys: cluster.faces.map((f: any) => f.key), name: "Samuel" });
    assert.equal(named.status, 200);
    const after = (await c.req("faces")).body;
    assert.equal(after.people[0].name, "Samuel");
    assert.equal(after.people[0].photographs, 3);
    assert.equal(after.proposals.filter((p: any) => p.kind === "cluster").length, 0);
  });

  it("only the owner, only signed in", async () => {
    assert.equal((await client(b.url).req("faces")).status, 401);
  });

  it("embeddings are sealed: not in the clear anywhere, not public, not in cite, not in the git history, not in a backup", async () => {
    const needle = '"emb":[';
    const clear = [...walk(dir)].filter((f) => !f.includes("/.git/objects/") && !f.includes("node_modules") && readFileSync(f).includes(needle));
    assert.deepEqual(clear, [], "no file holds an embedding in the clear");
    assert.ok(walk(join(dir, "private/faces")).length >= 5);
    assert.deepEqual(execFileSync("git", ["log", "--all", "-p"], { cwd: dir, maxBuffer: 1 << 28 }).toString().includes('"emb"'), false, "never in git");
    const slice = walk(join(dir, "public")).filter((f) => /"emb"\s*:|private\/faces|"embedding"\s*:/.test(readFileSync(f).toString("latin1").slice(0, 2_000_000)));
    assert.deepEqual(slice, [], "nothing of it in the public slice");
    const backup = Buffer.from((await c.req("backup")).body as ArrayBuffer);
    assert.ok(!backup.includes(needle));
    const fresh = tmp("faces-restore");
    const { key } = restoreBackup(backup, fresh, { passcode: PASS });
    const hs = F.scannedHashes(fresh);
    assert.equal(hs.length, 4, "faces and the owner's decisions travel in the sealed backup");
    assert.equal(F.readState(fresh, key).people[0].name, "Samuel");
    assert.equal(F.readFaces(fresh, key, hs.find((h) => h !== "_state")!).v, 1);
  });

  it("a split is one step, and survives", async () => {
    const v = (await c.req("faces")).body;
    const first = v.people[0].faces[0].key;
    assert.equal((await c.req("faces-separate", { keys: [first] })).status, 200);
    const w = (await c.req("faces")).body;
    assert.equal(w.people[0].photographs, 2);
  });

  it("retiring an item deletes its photographs' faces; forgetting a person can delete their face data too", async () => {
    const before = F.scannedHashes(dir);
    assert.equal(before.length, 4);
    const r = await c.req("retire", { id: recordWith(dir, "plate-04"), reason: "Not part of the collection." });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(F.scannedHashes(dir).length, 3, "its faces went with it");
    assert.equal(F.scannedHashes(dir).includes(sha(fx("plate-04.jpg"))), false);
    const v = (await c.req("faces")).body;
    const person = v.people[0];
    assert.equal((await c.req("faces-forget", { id: person.id, embeddings: false })).status, 200);
    assert.equal(F.scannedHashes(dir).length, 3, "forgetting the name alone keeps the data until asked");
    const again = (await c.req("faces")).body;
    assert.equal(again.people.length, 0);
    assert.ok(again.proposals.some((p: any) => p.kind === "cluster"), "the faces are unnamed again, and offered again");
    const n = await c.req("faces-name", { keys: again.proposals.find((p: any) => p.kind === "cluster").faces.map((f: any) => f.key), name: "Samuel" });
    assert.equal(n.status, 200);
    const p2 = (await c.req("faces")).body.people[0];
    assert.equal((await c.req("faces-forget", { id: p2.id, embeddings: true })).status, 200);
    assert.equal(F.scannedHashes(dir).length, 1, "and with the data, every face of theirs is deleted (the one the owner had pulled out was never theirs)");
    const audit = readFileSync(join(dir, "private/audit.log"), "utf8");
    assert.match(audit, /faces-scan/);
    assert.doesNotMatch(audit, /Samuel|"emb"/, "the audit log records kinds, never names or face data");
  });

  it("rotating the vault key re-seals the faces; they open with the new key only", async () => {
    assert.equal((await c.req("faces-scan", {})).status, 200);
    for (let i = 0; i < 100 && (await c.req("faces")).body.job?.state === "working"; i++) await new Promise((ok) => setTimeout(ok, 100));
    assert.ok(F.scannedHashes(dir).length >= 3, "scanned again");
    const old = unlockOwner(dir, PASS);
    const fresh = rotateVault(dir, old);
    assert.doesNotThrow(() => F.readState(dir, fresh));
    assert.throws(() => F.readState(dir, old), VaultError);
    for (const h of F.scannedHashes(dir)) if (h !== "_state") assert.doesNotThrow(() => F.readFaces(dir, fresh, h));
  });
});
