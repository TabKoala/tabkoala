// Reports whether the browser of launch() ends when its program is killed with a page open. Never fails.
// Usage: MARK=<text> node killed.mjs [browser arguments]
import { spawn } from "node:child_process";
import { once } from "node:events";
import { noneLeft } from "./processes.mjs";

const child = spawn(process.execPath, ["launch.mjs", "wait", ...process.argv.slice(2)], {
  cwd: import.meta.dirname,
  stdio: ["ignore", "pipe", "inherit"],
});
await once(child.stdout, "data");
child.kill("SIGKILL");
await once(child, "exit");
const start = Date.now();
try {
  await noneLeft("launch() with an open page after SIGKILL", 60);
  console.log(
    `INFO: after SIGKILL of a program with launch() and an open page, the browser ended within ${Math.ceil((Date.now() - start) / 1000)} s`,
  );
} catch (error) {
  console.log(
    `INFO: ${error.message
      .split(/\r?\n/)
      .map((line) => line.slice(0, 200))
      .join("\n")}`,
  );
}
