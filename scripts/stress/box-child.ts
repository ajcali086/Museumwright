/**
 * A museum box in its own process, for the forced-kill and soak runs: the parent can SIGKILL it mid-write.
 * Usage: box-child.ts <museum> <state-dir>. Prints one line, READY <url> <setup-code>, once listening.
 */
import { createMuseumServer } from "../../src/serve/server.ts";

const [museum, state] = process.argv.slice(2);
const { server, desk } = createMuseumServer({ museum, state, quiet: true });
server.listen(0, "127.0.0.1", () => {
  process.stdout.write(`READY http://127.0.0.1:${(server.address() as { port: number }).port} ${desk.setupCode}\n`);
});
