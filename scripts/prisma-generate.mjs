// postinstall: generate the Prisma client when the Prisma CLI is installed.
// Vercel installs the frontend scope with devDependencies omitted (prisma is a
// devDependency), where generating is neither possible nor needed; the API
// scope installs with --include=dev and still generates for real. A failing
// `prisma generate` still fails the install.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

let cli;
try {
  cli = createRequire(import.meta.url).resolve("prisma/build/index.js");
} catch {
  console.log("prisma-generate: Prisma CLI not installed in this scope; skipping client generation");
  process.exit(0);
}
const run = spawnSync(process.execPath, [cli, "generate", "--schema", "services/learning-backend/prisma/schema.prisma"], { stdio: "inherit" });
process.exit(run.status ?? 1);
