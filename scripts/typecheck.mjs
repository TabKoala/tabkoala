// Runs tsc with the types of the packages that the lint hook installed for itself, so that the repository needs no
// node_modules of its own.
import { execFileSync, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const modules = execFileSync("npm", ["root", "--global"], { encoding: "utf8", shell: process.platform === "win32" }).trim();
const config = path.join(os.tmpdir(), `tabkoala-tsconfig-${process.pid}.json`);
writeFileSync(
  config,
  JSON.stringify({
    extends: path.join(root, "tsconfig.json"),
    compilerOptions: {
      typeRoots: [path.join(modules, "@types")],
      paths: {
        "playwright-core": [path.join(modules, "playwright-core/index.d.ts")],
        tabkoala: [path.join(root, "js/tabkoala/index.d.ts")],
      },
    },
    include: ["js/**/*.js", "js/**/*.d.ts", "test/**/*.mjs", "scripts/**/*.mjs"].map((pattern) => path.join(root, pattern)),
  }),
);
const result = spawnSync(process.execPath, [path.join(modules, "typescript/bin/tsc"), "--project", config], { stdio: "inherit" });
process.exit(result.status ?? 1);
