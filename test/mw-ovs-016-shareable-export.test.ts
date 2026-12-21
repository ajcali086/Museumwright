/**
 * MW-OVS-016: the shareable export (what a phone, a family member's session or
 * the owner's "copy to share" gets) leaves out the files of private and
 * held-back records, but not the files that quote them: evidence.json,
 * links.json, entities, questions and the corrections queue, which cite spans
 * word for word. So the copy carries a private record's words, and the names
 * the machine noticed in it, to whoever it is shared with.
 *
 * Fails before a fix, passes after.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const SECRET = "Zebulon Quarrytown";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "" };

const allText = (root: string): string => {
  let out = "";
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else out += `\n--- ${p}\n` + readFileSync(p, "utf8");
    }
  };
  walk(root);
  return out;
};

for (const hiddenAs of ["private", "unverified"] as const) {
  describe(`MW-OVS-016 a shareable export carries none of a ${hiddenAs} record's words`, () => {
    let b: Box;
    let owner: ReturnType<typeof client>;
    before(async () => {
      const dir = freshMuseum(`ovs016-${hiddenAs}`);
      const hidden = hiddenAs === "private" ? { ...v, visibility: "private" } : { rights_holder: "unknown", held: true, credit: "", status: "unverified" };
      write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Letter", passages: [{ id: "p1", text: "Sam flew out of Martinez in 1941." }] });
      write(dir, "src/model/records/r-0003.json", { ...hidden, id: "r-0003", kind: "document", title: "Diary", passages: [{ id: "p1", text: `Uncle ${SECRET} hid the deed in 1941.` }] });
      write(dir, "src/model/evidence.json", [{ id: "ev-001", claim: { span: "r-0003#p1", quote: `${SECRET} hid the deed` }, record: "r-0001", type: "supports", curator: "t", date: "2026-12-20" }]);
      write(dir, "src/data/corrections/c-0001.json", { id: "c-0001", kind: "name", target: "r-0003#p1", proposed_text: SECRET, entity_kind: "person", reason: "Noticed by the built-in name patterns.", proposed_by: "mw", date: "2026-12-20", status: "proposed" });
      git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
      b = await box(dir, tmp(`ovs016-${hiddenAs}-state`));
      owner = client(b.url);
      await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
      await owner.req("vault-init", { passcode: OWNER });
    });
    after(() => b?.server.close());

    it("no file in the copy holds the hidden record's words or the name noticed in it", async () => {
      const r = await owner.req("export?shareable=1");
      assert.equal(r.status, 200);
      const at = tmp(`ovs016-${hiddenAs}-x`);
      writeFileSync(join(at, "x.tar.gz"), Buffer.from(r.body as ArrayBuffer));
      const into = join(at, "out");
      mkdirSync(into);
      execFileSync("tar", ["-xzf", join(at, "x.tar.gz"), "-C", into]);
      const text = allText(into);
      assert.ok(!text.includes("r-0003.json"), "the record file itself is left out");
      const hit = text.split("\n--- ").find((chunk) => chunk.includes(SECRET));
      assert.equal(hit, undefined, `the copy carries "${SECRET}" in ${hit?.split("\n")[0]}`);
    });
  });
}
