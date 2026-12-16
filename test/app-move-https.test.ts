/**
 * The move's health check, with phone access on: the box listens over https, so
 * asking it over plain http (as 0.1.4 did) never worked and every move rolled back.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { askBox } from "../src/app.ts";
import { createMuseumServer } from "../src/serve/server.ts";
import { localTls } from "../src/serve/tls.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";

describe("the health check asks the way the box listens", () => {
  let port = 0;
  let close = () => {};
  let ca = "";
  const NAME = "mill.local";
  before(async () => {
    const state = tmp("amh-state");
    const tls = localTls(state, [NAME], []);
    ca = tls.ca;
    const dir = freshMuseum("amh");
    const { server } = createMuseumServer({ museum: dir, state, tls, publicUrl: `https://${NAME}:0`, quiet: true });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    port = (server.address() as { port: number }).port;
    close = () => server.close();
  });
  after(() => close());
  it("reaches an https box by its name, over its own certificate", async () => {
    const r = await askBox(port, NAME, ca);
    assert.equal(r.ok, true);
    assert.equal((r.json as { ok?: boolean }).ok, true);
  });
  it("plain http to the https listener fails (what 0.1.4 did)", async () => {
    await assert.rejects(askBox(port, NAME, undefined));
  });
});
