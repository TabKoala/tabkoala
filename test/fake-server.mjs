// Answers "tabkoala login": one pending reply, one failure of the server, then a key. With DENY=1 the user cancels.
// Has no list of browsers, as before the release.
import http from "node:http";

let polls = 0;
const server = http
  .createServer(async (request, response) => {
    if (request.method === "GET") return response.writeHead(404).end();
    // Without the name of TabKoala, the sign-in fails.
    if (!/^tabkoala-(js|python)\//.test(request.headers["user-agent"])) return response.writeHead(403).end("{}");
    let text = "";
    for await (const part of request) text += part;
    const body = JSON.parse(text);
    const base = `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`;
    let status = 400;
    /** @type {object} */
    let reply = { error: "invalid_request" };
    if (request.url === "/auth/device/code" && body.client_id === "tabkoala-cli") {
      polls = 0;
      [status, reply] = [
        200,
        {
          device_code: "secret-device-code",
          user_code: "ABCD2345",
          verification_uri_complete: `${base}/device?user_code=ABCD2345`,
          interval: 0.1,
        },
      ];
    } else if (request.url === "/v1/login" && body.device_code === "secret-device-code") {
      const poll = polls++;
      if (poll === 1) return response.writeHead(502).end("<h1>Bad Gateway</h1>");
      if (poll === 0) reply = { error: "authorization_pending" };
      else if (process.env.DENY) reply = { error: "access_denied" };
      else [status, reply] = [200, { key: `tk_${"1".repeat(48)}` }];
    }
    response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(reply));
  })
  .listen(Number(process.argv[2]), "127.0.0.1");
