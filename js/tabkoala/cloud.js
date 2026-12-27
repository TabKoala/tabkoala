import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { TabKoalaError } from "./errors.js";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

// The same texts in every language. test/cloud-errors.json has them too.
const errors = {
  invalid_key: 'The API key is not valid. Run "tabkoala login" again, or check TABKOALA_API_KEY.',
  account_blocked: "This account is blocked. Write to support@tabkoala.com.",
  cloud_not_enabled: "This account does not have access to the cloud yet.",
  proxy_required: "The cloud needs your own proxy. Set the proxy option.",
  invalid_proxy: "The proxy address is not valid. Use http, https, socks5 or socks5h, with a host and a port.",
  proxy_failed: "The proxy does not work. Check its address, user name and password.",
  concurrency_limit: "This account cannot run more cloud browsers at the same time. Close one first.",
  too_many_requests: "This account started too many cloud browsers. Try again later.",
  monthly_limit: "This account has used its cloud time for this month. It resets on the 1st (UTC).",
  cloud_busy: "All cloud browsers are in use. Try again in a few minutes.",
  cloud_disabled: "The cloud is not open at the moment.",
};

function readKey() {
  let key = process.env.TABKOALA_API_KEY;
  if (!key) {
    try {
      key = readFileSync(path.join(os.homedir(), ".tabkoala", "key"), "utf8");
    } catch {
      throw new TabKoalaError("no_api_key", 'The cloud needs an API key. Run "tabkoala login", or set TABKOALA_API_KEY.');
    }
  }
  key = key.trim();
  // An HTTP library would repeat a key with a wrong character in its error message.
  if (!/^tk_[0-9a-f]{48}$/.test(key)) throw new TabKoalaError("invalid_key", errors.invalid_key);
  return key;
}

// encodeURIComponent leaves !'()* as they are, and the other languages escape them.
const encode = (text) =>
  encodeURIComponent(text).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

/** @param {{ server?: string, bypass?: string, username?: string, password?: string }} [proxy] */
function proxyAddress({ server, bypass, username, password } = {}) {
  if (!server) throw new TabKoalaError("proxy_required", errors.proxy_required);
  if (bypass) throw new TabKoalaError("unsupported_option", "The cloud cannot bypass the proxy. Remove the bypass option.");
  const address = server.includes("://") ? server : `http://${server}`;
  if (!username && !password) return address;
  if (address.includes("@"))
    throw new TabKoalaError(
      "unsupported_option",
      "The proxy address already has a user name. Remove it, or the username and password options.",
    );
  return address.replace("://", () => `://${encode(username ?? "")}:${encode(password ?? "")}@`);
}

async function request(key, method, route, body, seconds) {
  let reply;
  try {
    reply = await fetch((process.env.TABKOALA_API_URL || "https://api.tabkoala.com") + route, {
      method,
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "user-agent": `tabkoala-js/${version}` },
      body: body && JSON.stringify(body),
      redirect: "manual", // Another server must not get the key or the proxy.
      signal: AbortSignal.timeout(seconds * 1000),
    });
  } catch {
    throw new TabKoalaError("unreachable", "Could not reach the TabKoala server.");
  }
  return { status: reply.status, body: (await reply.json().catch(() => null)) ?? {} };
}

/** Checks the launch options for the cloud, and returns a function that starts a session with them. */
export function prepareCloud({ proxy, ...local }) {
  const names = Object.keys(local).filter((name) => local[name] !== undefined);
  if (names.length)
    throw new TabKoalaError(
      "unsupported_option",
      `The cloud option works only with the proxy option. Remove: ${names.join(", ")}`,
    );
  const address = proxyAddress(proxy);
  const key = readKey();

  return async () => {
    // The server waits up to 90 seconds for the browser.
    const { status, body } = await request(key, "POST", "/v1/sessions", { proxy: address }, 100);
    if (status !== 201 || !body.id || !body.connectUrl) {
      if (Object.hasOwn(errors, body.error)) throw new TabKoalaError(body.error, errors[body.error]);
      throw new TabKoalaError("unexpected_reply", `The TabKoala server sent an unexpected reply (status ${status}).`);
    }
    return {
      connectUrl: body.connectUrl,
      // The session also ends without this, when the connection closes. This waits until the server knows it.
      // A status of 404 means that it has ended already.
      end: async () => {
        const reply = await request(key, "DELETE", `/v1/sessions/${body.id}`, undefined, 30).catch(() => undefined);
        if (!reply || (reply.status >= 300 && reply.status !== 404))
          process.stderr.write("Could not end the cloud session. It ends when its connection closes.\n");
      },
    };
  };
}
