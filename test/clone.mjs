// Runs the commands of every ```sh block of the READMEs and of the skill, as written, against a fresh clone, and then
// uses what they installed. Usage: node clone.mjs <empty directory>. Needs TABKOALA_BROWSER_PATH.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { client } from "./commands.mjs";

const work = path.resolve(process.argv[2]).replaceAll("\\", "/");
const root = fileURLToPath(new URL("..", import.meta.url));
const clone = `${work}/tabkoala`;
const windows = process.platform === "win32";
const bash = process.env.TEST_BASH || "bash";
mkdirSync(`${work}/bin`, { recursive: true });
execFileSync("git", ["clone", "--quiet", root, clone], { stdio: "inherit" });

// Claude Code is not installed here. This takes its place, and keeps what it was called with.
writeFileSync(`${work}/bin/claude`, '#!/bin/sh\nprintf "%s\\n" "$@" >claude.args\n');
chmodSync(`${work}/bin/claude`, 0o755);
// pip installs into the virtual environment that is active, as the READMEs ask.
execFileSync("uv", ["venv", "--quiet", "--seed", `${work}/venv`], { stdio: "inherit" });
const env = {
  ...process.env,
  PATH: [`${work}/bin`, `${work}/venv/${windows ? "Scripts" : "bin"}`, process.env.PATH].join(path.delimiter),
};

const read = (file) => readFileSync(`${clone}/${file}`, "utf8").replaceAll("\r\n", "\n");
const blocks = (file, language) =>
  [...read(file).matchAll(new RegExp(`^\`\`\`${language}\n(.*?)^\`\`\``, "gms"))].map((m) => m[1]);

/** The commands of a file, with the paths of this computer and the clone filled in. */
function commands(file) {
  const found = blocks(file, "sh").join("");
  assert.ok(found, `${file} has no sh block`);
  const script = found
    .replaceAll("https://github.com/TabKoala/tabkoala", clone)
    .replaceAll("/path/to/tabkoala", clone)
    .replaceAll('"/path/to/chrome"', "/path/to/chrome")
    .replaceAll("/path/to/chrome", '"$TABKOALA_BROWSER_PATH"');
  // What a README says to write differently on Windows.
  return windows
    ? script.replaceAll(".venv/bin/", ".venv/Scripts/").replaceAll("python3 ", "python ").replaceAll("./mvnw", "./mvnw.cmd")
    : script;
}

const sh = (cwd, script) =>
  execFileSync(bash, ["-ec", script], { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 600_000 });

/** Runs the commands of a file in a new directory, after write() has put the files there. */
function follow(name, file, write) {
  const directory = `${work}/${name}`;
  mkdirSync(directory);
  write?.(directory);
  const output = sh(directory, commands(file));
  return { directory, output };
}

function page(directory, script) {
  assert.match(sh(directory, script), /Example Domain/, directory);
}

/** The arguments that "claude" was called with. */
const recorded = (directory) => readFileSync(`${directory}/claude.args`, "utf8").trim().split(/\r?\n/);

// The server that "claude mcp add ... -- command" was given must open a page. It keeps no data in the home directory.
async function mcp(directory) {
  const args = recorded(directory);
  const set = args[args.indexOf("--env") + 1].split(/=(.*)/s);
  const server = spawn(bash, ["-c", 'exec "$0" "$@"', ...args.slice(args.indexOf("--") + 1), "--isolated"], {
    cwd: directory,
    env: { ...env, [set[0]]: set[1] },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exit = once(server, "exit");
  const call = await client({ stdin: server.stdin, lines: createInterface({ input: server.stdout })[Symbol.asyncIterator]() });
  const result = await call("tools/call", { name: "browser_navigate", arguments: { url: "https://example.com" } });
  assert.match(JSON.stringify(result), /Example Domain/);
  server.stdin.end();
  await exit;
}

const example = (file, language, name) => (directory) => writeFileSync(`${directory}/${name}`, blocks(file, language)[0]);

let { directory } = follow("root", "README.md");
writeFileSync(`${directory}/example.mjs`, blocks("README.md", "js")[0]);
page(directory, "node example.mjs");
sh(directory, "python -c 'import tabkoala'");

({ directory } = follow("js", "js/tabkoala/README.md", example("js/tabkoala/README.md", "js", "example.mjs")));
page(directory, "node example.mjs");

({ directory } = follow("python", "python/tabkoala/README.md", example("python/tabkoala/README.md", "python", "example.py")));
page(directory, "python example.py");

for (const name of ["js", "python"]) await mcp(follow(`${name}-mcp`, `${name}/tabkoala-mcp/README.md`).directory);

({ directory } = follow("plugin", "plugin/README.md"));
// The plugin starts the server with exactly this.
assert.equal(sh(directory, "npx -y tabkoala-mcp --version").trim(), "0.1.0");

({ directory } = follow("skill", "plugin/skills/tabkoala/SKILL.md"));
sh(directory, "python -c 'import tabkoala' && node -e 'import(\"tabkoala\")'");

({ directory } = follow("examples", "examples/README.md"));
assert.equal(sh(directory, "npx tabkoala --version").trim(), "0.1.0");

({ directory } = follow("csharp", "csharp/README.md"));
writeFileSync(`${directory}/Program.cs`, blocks("csharp/README.md", "csharp")[0]);
page(directory, "dotnet run");

({ directory } = follow("go", "go/README.md", example("go/README.md", "go", "main.go")));
page(directory, "go run .");

// The Maven project takes the dependency and the code from the README. The rest is what any project has.
follow("java-install", "java/README.md");
directory = `${work}/java`;
mkdirSync(`${directory}/src/main/java`, { recursive: true });
const code = blocks("java/README.md", "java")[0].split("\n");
const imports = code.filter((line) => line.startsWith("import "));
const body = code.filter((line) => !line.startsWith("import "));
writeFileSync(
  `${directory}/src/main/java/Example.java`,
  `${imports.join("\n")}\n\npublic class Example {\n  public static void main(String[] args) {\n${body.join("\n")}  }\n}\n`,
);
writeFileSync(
  `${directory}/pom.xml`,
  `<project xmlns="http://maven.apache.org/POM/4.0.0">
<modelVersion>4.0.0</modelVersion><groupId>check</groupId><artifactId>check</artifactId><version>1</version>
<properties><maven.compiler.release>8</maven.compiler.release></properties>
<dependencies>${blocks("java/README.md", "xml")[0]}</dependencies>
</project>
`,
);
const mvnw = `"${clone}/java/mvnw${windows ? ".cmd" : ""}"`;
sh(directory, `${mvnw} -q -B -f pom.xml compile dependency:build-classpath -Dmdep.outputFile=classpath`);
page(directory, `java -cp "target/classes${windows ? ";" : ":"}$(cat classpath)" Example`);

console.log("commands of the READMEs ok");
