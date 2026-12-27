// Checks the cloud option with a fake TabKoala server. Its browser is a local one. Nothing leaves this computer.
// Usage: node cloud.mjs launch <command that runs the cases in CLOUD_CASES>
//        node cloud.mjs mcp <bin directory>
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import { serve } from "tabkoala";
import { client, commands } from "./commands.mjs";
import { windows } from "./processes.mjs";

const [group, ...command] = process.argv.slice(2);
const errors = JSON.parse(readFileSync(new URL("cloud-errors.json", import.meta.url), "utf8"));
const key = `tk_${"ab12".repeat(12)}`;
const username = "us er@x:y";
const password = `p:a/s?s#w%ö+!'()*~&=$"\\`;
// Exactly this must arrive at the server.
const login = "us%20er%40x%3Ay:p%3Aa%2Fs%3Fs%23w%25%C3%B6%2B%21%27%28%29%2A~%26%3D%24%22%5C";
const connectToken = "0123456789secret"; // gitleaks:allow - made up for this check
const secrets = [password, login.split(":")[1], key, connectToken];

const local = await serve({ port: 0 });
const { webSocketDebuggerUrl } = await (await fetch(`${local.endpoint}/json/version`)).json();

// The name of the proxy decides what happens: proxy_failed.test gives the error proxy_failed.
const seen = [];
let running = 0;
// The reply to the end of each session. The session of gone.test cannot be ended.
const ends = { "/v1/sessions/session-1": 204, "/v1/sessions/session-gone": 500 };
const server = http
  .createServer(async (request, response) => {
    const body = await text(request);
    const reply = (status, value, headers) => response.writeHead(status, headers).end(value && JSON.stringify(value));
    // The website refuses the default names of some HTTP libraries.
    if (!/^tabkoala-(js|python|csharp|java|go)\/0\.1\.0$/.test(request.headers["user-agent"]))
      seen.push(`user agent: ${request.headers["user-agent"]}`);
    if (request.headers.authorization !== `Bearer ${key}`) return reply(401, { error: "invalid_key" });
    if (request.method === "DELETE" && Object.hasOwn(ends, request.url)) {
      running--;
      return reply(ends[request.url]);
    }
    if (request.method !== "POST" || request.url !== "/v1/sessions") {
      seen.push(`${request.method} ${request.url}`);
      return reply(404, { error: "not_found" });
    }
    const { proxy } = JSON.parse(body);
    seen.push(proxy);
    const host = proxy.match(/([\w-]+)\.test/)[1];
    const error = errors.find(({ code }) => code === host);
    if (error) return reply(error.status, { error: error.code });
    if (host === "dropped") return request.socket.destroy();
    if (host === "redirect") return reply(307, undefined, { location: "/elsewhere" });
    if (host === "unknown") return reply(500, { error: "toString" });
    if (host === "page") return response.writeHead(502).end("<html>");
    if (running) return reply(429, { error: "concurrency_limit" });
    running++;
    const connectUrl = host === "gone" ? "ws://127.0.0.1:1/connect" : webSocketDebuggerUrl;
    reply(201, {
      id: host === "gone" ? "session-gone" : "session-1",
      connectUrl: `${connectUrl}?token=${connectToken}`,
      seconds: 900,
    });
  })
  .listen(0, "127.0.0.1");
await new Promise((resolve) => server.on("listening", resolve));

const homes = mkdtempSync(path.join(os.tmpdir(), "tabkoala-cloud-"));
mkdirSync(`${homes}/key/.tabkoala`, { recursive: true });
writeFileSync(`${homes}/key/.tabkoala/key`, `${key}\n`);
mkdirSync(`${homes}/none`);
const home = (name) => ({
  HOME: `${homes}/${name}`,
  USERPROFILE: `${homes}/${name}`,
  JAVA_TOOL_OPTIONS: `-Duser.home=${homes}/${name}`,
});
const { TABKOALA_API_KEY, TABKOALA_PROXY, ...inherited } = process.env;
const base = {
  ...inherited,
  TABKOALA_API_URL: `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`,
};
const noSecrets = (output) => {
  for (const secret of secrets) assert.ok(!output.includes(secret), `the output contains ${secret}: ${output}`);
};

async function launch(env, cases) {
  // Some languages do not read other letters from the environment.
  const list = JSON.stringify(cases).replace(/[^ -~]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
  const child = spawn(command[0], command.slice(1), {
    env: { ...base, ...env, CLOUD_CASES: list },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exit = new Promise((resolve) => child.on("exit", resolve));
  const [stdout, stderr] = await Promise.all([text(child.stdout), text(child.stderr)]);
  noSecrets(stdout + stderr);
  assert.equal(await exit, 0, stdout + stderr);
  const unended = stderr.split("Could not end the cloud session. It ends when its connection closes.").length - 1;
  assert.equal(unended, cases.filter((options) => options.proxy?.server.includes("//gone.")).length, stderr);
  return stdout
    .split(/\r?\n/)
    .filter((line) => line.startsWith("RESULT "))
    .map((line) => JSON.parse(line.slice(7)));
}

const proxy = (server) => ({ proxy: { server, username, password } });
const fails = { proxy: { server: "http://proxy_failed.test:8080" } };
const message = (code) => errors.find((error) => error.code === code).text;

// The errors that the server does not name, by how their text starts.
const ownErrors = [
  ["Could not connect", "connect_failed"],
  ["Could not reach", "unreachable"],
  ["The TabKoala server sent", "unexpected_reply"],
  ["The cloud needs an API key", "no_api_key"],
  ["The cloud option works", "unsupported_option"],
  ["The cloud cannot bypass", "unsupported_option"],
  ["The proxy address already", "unsupported_option"],
];
const codeOf = (text) =>
  errors.find((error) => error.text === text)?.code ?? ownErrors.find(([start]) => text.startsWith(start))?.[1];

// Java and .NET can be told where their Playwright driver is, so it can be made to be missing.
const language = path.basename(command[0] ?? "").replace(/\.exe$/, "");
const noDriver = {
  java: { JAVA_TOOL_OPTIONS: "-Dplaywright.cli.dir=/nowhere" },
  dotnet: { PLAYWRIGHT_DRIVER_SEARCH_PATH: "/nowhere" },
}[language];

async function checkLaunch() {
  const table = [
    // close() on an interrupted thread fails in Playwright for Java. The session must end all the same.
    ...(language === "java" ? [[{ interrupted: true, ...proxy("good.test:8080") }, null, `http://${login}@good.test:8080`]] : []),
    [proxy("good.test:8080"), null, `http://${login}@good.test:8080`],
    // The server allows one session at a time, so this also checks that close() waits for the end of the first.
    [{ proxy: { server: "socks5://u:p@good.test:1080" } }, null, "socks5://u:p@good.test:1080"],
    [{ proxy: { server: "https://good.test:443", username: "only" } }, null, "https://only:@good.test:443"],
    [proxy("http://gone.test:8080"), "Could not connect to the cloud browser.", `http://${login}@gone.test:8080`],
    ...errors.map(({ code, text }) => [proxy(`http://${code}.test:8080`), text, `http://${login}@${code}.test:8080`]),
    ...[
      ["redirect", 307],
      ["unknown", 500],
      ["page", 502],
    ].map(([host, status]) => [
      proxy(`http://${host}.test:8080`),
      `The TabKoala server sent an unexpected reply (status ${status}).`,
      `http://${login}@${host}.test:8080`,
    ]),
    // The server must see this only once: a request that is sent again could start a second session.
    [proxy("http://dropped.test:8080"), "Could not reach the TabKoala server.", `http://${login}@dropped.test:8080`],
    // The server must not see these.
    [{}, message("proxy_required")],
    [{ headless: true, ...proxy("good.test:8080") }, "The cloud option works only with the proxy option. Remove: headless"],
    [{ proxy: { server: "good.test:8080", bypass: "x.test" } }, "The cloud cannot bypass the proxy. Remove the bypass option."],
    [
      proxy("http://u:p@good.test:8080"),
      "The proxy address already has a user name. Remove it, or the username and password options.",
    ],
  ];
  const results = await launch(
    { TABKOALA_API_KEY: key },
    table.map(([options]) => options),
  );
  assert.equal(results.length, table.length);
  table.forEach(([, error], i) => {
    if (error) {
      assert.equal(results[i].error?.toLowerCase(), error.toLowerCase());
      assert.equal(results[i].code, codeOf(error), error);
      return;
    }
    assert.equal(results[i].title, "cloud", JSON.stringify(results[i]));
    assert.notEqual(results[i].size, "1280x720", "the viewport must not be fixed");
  });
  assert.deepEqual(
    seen.splice(0),
    table.flatMap(([, , address]) => address ?? []),
  );
  assert.equal(running, 0, "every session must have ended");

  const one = async (env) => (await launch(env, [fails]))[0].error;
  const [none, wrong, unreachable, file] = await Promise.all([
    one(home("none")),
    one({ TABKOALA_API_KEY: `${key}\nx` }),
    one({ TABKOALA_API_KEY: key, TABKOALA_API_URL: "http://127.0.0.1:1" }),
    // .NET on Windows does not take the home directory from the environment.
    windows && command[0] === "dotnet" ? message("proxy_failed") : one(home("key")),
  ]);
  assert.equal(none, 'The cloud needs an API key. Run "tabkoala login", or set TABKOALA_API_KEY.');
  assert.equal(wrong, message("invalid_key"));
  assert.equal(unreachable, "Could not reach the TabKoala server.");
  assert.equal(file, message("proxy_failed"));

  // An address without "http://" or "https://".
  for (const url of ["example.com", "localhost:1"]) {
    assert.equal(await one({ TABKOALA_API_KEY: key, TABKOALA_API_URL: url }), "Could not reach the TabKoala server.", url);
  }
  seen.splice(0);
  // The driver starts before the session: a session counts from the moment it exists.
  if (noDriver) {
    assert.ok(await one({ TABKOALA_API_KEY: key, ...noDriver }));
    assert.deepEqual(seen, [], "no session without a driver");
  }
}

async function checkMcp() {
  const { run, start } = commands(command[0]);
  const refuse = (args, env) => {
    const { status, stderr } = run("tabkoala-mcp", ["--cloud", ...args], { ...base, ...env });
    assert.equal(status, 1);
    return stderr.trim();
  };
  const address = `http://${login}@good.test:8080`;
  assert.match(refuse([], { TABKOALA_API_KEY: key }), /^The cloud needs your own proxy\. Set TABKOALA_PROXY/);
  assert.match(refuse([], { ...home("none"), TABKOALA_PROXY: address }), /^The cloud needs an API key\./);
  assert.equal(
    refuse(["--proxy-server=http://a:b@c", "--headed"], { TABKOALA_API_KEY: key, TABKOALA_PROXY: address }),
    "These options do not work with --cloud: --proxy-server, --headed",
  );

  /** @returns {Promise<[import("./commands.mjs").Started, (name: string, args?: object) => Promise<string>]>} */
  const session = async (proxyServer) => {
    const mcp = start("tabkoala-mcp", ["--cloud"], "pipe", {
      env: { ...base, TABKOALA_API_KEY: key, TABKOALA_PROXY: proxyServer },
      stderr: "pipe",
    });
    mcp.log = text(mcp.stderr);
    const call = await client(mcp);
    return [
      mcp,
      async (name, args = {}) => {
        const result = JSON.stringify(await call("tools/call", { name, arguments: args }));
        noSecrets(result);
        return result;
      },
    ];
  };
  const page = { url: "data:text/html,<title>cloud</title>" };

  const [bad, useBad] = await session(`http://${login}@proxy_failed.test:8080`);
  assert.ok((await useBad("browser_navigate", page)).includes(message("proxy_failed")));
  bad.stdin.end();
  await bad.done;
  noSecrets(await bad.log);
  seen.length = 0;

  for (const stop of /** @type {("close" | NodeJS.Signals)[]} */ (windows ? ["close"] : ["close", "SIGTERM"])) {
    const [mcp, use] = await session(address);
    assert.deepEqual(seen, [], "no session before the first use");
    // After browser_close, the next use starts a new session.
    for (let i = 0; i < 2; i++) {
      assert.match(await use("browser_navigate", page), /Page Title: cloud/);
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the page evaluates this text
      assert.doesNotMatch(await use("browser_evaluate", { function: "() => `${innerWidth}x${innerHeight}`" }), /1280x720/);
      if (!windows) noSecrets(execFileSync("ps", ["-Ao", "args"], { encoding: "utf8", maxBuffer: 1e8 }));
      if (!i) await use("browser_close");
    }
    assert.deepEqual(seen.splice(0), [address, address]);
    if (stop === "close") mcp.stdin.end();
    else mcp.kill(stop);
    await mcp.done;
    assert.equal(running, 0, `the session must have ended after ${stop}`);
    noSecrets(await mcp.log);
  }
}

try {
  await (group === "mcp" ? checkMcp() : checkLaunch());
} finally {
  await local.browser.close();
  server.close();
  server.closeAllConnections();
}
console.log(`cloud ${group} ok`);
