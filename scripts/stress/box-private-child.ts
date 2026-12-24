/** As box-child.ts, for a push to a repository on this disk: it answers for GitHub that the repository is private. */
import { createMuseumServer } from "../../src/serve/server.ts";

const [museum, state] = process.argv.slice(2);
const { server, desk } = createMuseumServer({ museum, state, quiet: true, repoVisibility: async () => "private" });
server.listen(0, "127.0.0.1", () => {
  process.stdout.write(`READY http://127.0.0.1:${(server.address() as { port: number }).port} ${desk.setupCode}\n`);
});
