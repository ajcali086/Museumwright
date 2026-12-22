/**
 * The editor's config (Andrew's ruling, 2026-12-21, 6:06 PM PT: "visitor-safe, and exclude from deploy — both"). The designers found
 * that public/admin/config.yml filled its dropdowns from the whole model: a private title, an unverified title, their captions and
 * passages, a person only a private record names, and their IDs and kinds, all in a file `npm run build` wrote into public/, which the
 * host publishes at /admin/config.yml.
 *
 *   (a) the lists are built from the visitor-safe slice alone: no private or unverified record, no person only such a record names,
 *       none of their titles, captions, passages, IDs or kinds;
 *   (b) config.yml is not in what is deployed (public/ after `npm run build`), even when a dev run left one there;
 *   (c) the editor still works from the visitor-safe lists: the config parses, every collection is there, and the dropdowns offer
 *       what a visitor may see. (Chromium: test/admin.test.ts opens the editor on this config.)
 *
 * Data: SYNTHETIC.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, describe, it } from "node:test";
import { freshMuseum, run } from "./helpers.ts";

const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "" };

/** Words only a private record, an unverified record, or a person they alone name hold. None may reach config.yml. */
const MARKERS = [
  "r-0002", "Zephyrine Quill Box", "Velmora", "Ostrander", // private: id, title, caption, passage
  "r-0003", "Marrowgate Ledger", "Tessaline", "Quorvath", // unverified: id, title, caption, passage
  "Orrin Valecrest", "5a3c0002", // a person anchored only to the private record
  "ev-002", "ev-003", // evidence resting on the hidden records
  "· image —", "· log —", // the hidden records' kinds, as a record's label would carry them (the shown one is a document)
];

function museum() {
  const dir = freshMuseum("config-yml");
  write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Harbor Lantern Letter", caption: "A letter about the harbor lantern.", passages: [{ id: "p1", text: "The lantern was lit at dusk." }] });
  write(dir, "src/model/records/r-0002.json", { ...v, visibility: "private", id: "r-0002", kind: "image", title: "Zephyrine Quill Box", caption: "Velmora's box, kept at home.", passages: [{ id: "p1", text: "Ostrander wrote this inside the lid for Orrin Valecrest." }] });
  write(dir, "src/model/records/r-0003.json", { rights_holder: "unknown", held: true, credit: "", status: "unverified", id: "r-0003", kind: "log", title: "Marrowgate Ledger", caption: "Tessaline's accounts.", passages: [{ id: "p1", text: "Paid to Quorvath, 1931." }] });
  write(dir, "src/model/entities/harbor.json", { id: "5a3c0001", slug: "harbor", kind: "place", label: "Harbor", anchors: ["r-0001"] });
  write(dir, "src/model/entities/orrin.json", { id: "5a3c0002", slug: "orrin", kind: "person", label: "Orrin Valecrest", anchors: ["r-0002"] });
  write(dir, "src/model/evidence.json", [
    { id: "ev-001", claim: { span: "r-0001#p1", quote: "lantern" }, record: "r-0001", type: "supports", curator: "A", date: "2026-12-21" },
    { id: "ev-002", claim: { span: "r-0001#p1", quote: "lantern" }, record: "r-0002", type: "supports", curator: "A", date: "2026-12-21" },
    { id: "ev-003", claim: { span: "r-0001#p1", quote: "dusk" }, record: "r-0003", type: "qualifies", curator: "A", date: "2026-12-21" },
  ]);
  return dir;
}

const npm = (dir: string, script: string) => {
  const r = spawnSync("npm", ["run", "--silent", script], { cwd: dir, encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr };
};

describe("the editor's config is visitor-safe and never deployed (Andrew, 2026-12-21)", () => {
  let dir: string;
  let config: string;
  before(() => {
    dir = museum();
    const built = run(dir, "scripts/cms-build.ts");
    assert.equal(built.code, 0, built.out);
    config = readFileSync(join(dir, "public/admin/config.yml"), "utf8");
  });

  it("control: the fixture holds every marker, so a config filled from the whole model would carry them", () => {
    const all = ["r-0002.json", "r-0003.json"].map((f) => readFileSync(join(dir, "src/model/records", f), "utf8")).join("\n") + readFileSync(join(dir, "src/model/entities/orrin.json"), "utf8") + readFileSync(join(dir, "src/model/evidence.json"), "utf8");
    for (const m of MARKERS.filter((m) => !m.startsWith("·"))) assert.ok(all.includes(m), m);
  });

  it("attack (a): no private or unverified record, no person only a private record names, none of their words, IDs or kinds in config.yml", () => {
    for (const m of MARKERS) assert.ok(!config.includes(m), `config.yml carries "${m}"`);
  });

  it("attack (b): `npm run build`, what the host runs, leaves config.yml out of public/, even when a dev run left one there", () => {
    assert.ok(existsSync(join(dir, "public/admin/config.yml")), "a dev run's config is there before the build");
    const built = npm(dir, "build");
    assert.equal(built.code, 0, built.out);
    assert.ok(!existsSync(join(dir, "public/admin/config.yml")), "config.yml is not in the deploy output");
    const vercel = JSON.parse(readFileSync(join(dir, "vercel.json"), "utf8"));
    assert.equal(vercel.buildCommand, "npm run build");
    assert.equal(vercel.outputDirectory, "public");
    assert.ok(existsSync(join(dir, "public/data/museum.json")), "the site itself is built");
    assert.ok(existsSync(join(dir, "public/admin/index.html")), "the editor's page is still there");
  });

  it("the dev path is as it was: building the slice without --deploy leaves the editor's config in place", () => {
    assert.equal(run(dir, "scripts/cms-build.ts").code, 0);
    const built = run(dir, "scripts/build-public.ts");
    assert.equal(built.code, 0, built.out);
    assert.ok(existsSync(join(dir, "public/admin/config.yml")));
  });

  it("(c) the editor still works from the visitor-safe lists: the config parses, every collection is there, the dropdowns offer what a visitor may see", () => {
    const cfg = JSON.parse(config.replace(/^#.*\n/gm, "")) as { backend: { name: string }; collections: { name: string; fields?: unknown[]; folder?: string; files?: unknown[] }[] };
    assert.equal(cfg.backend.name, "github");
    assert.deepEqual(cfg.collections.map((c) => c.name).sort(), ["both_stand", "corrections", "entities", "evidence", "links", "questions", "records"]);
    const options: { label: string; value: string }[] = [];
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!n || typeof n !== "object") return;
      const o = n as Record<string, unknown>;
      if (Array.isArray(o.options)) for (const x of o.options) if (x && typeof x === "object") options.push(x as { label: string; value: string });
      Object.values(o).forEach(walk);
    };
    walk(cfg);
    const values = new Set(options.map((o) => o.value));
    for (const want of ["r-0001", "5a3c0001", "ev-001", "r-0001#p1"]) assert.ok(values.has(want), `a dropdown offers ${want}`);
    assert.ok(options.some((o) => o.label.includes("Harbor Lantern Letter")), "the shown record is offered by its title");
  });
});
