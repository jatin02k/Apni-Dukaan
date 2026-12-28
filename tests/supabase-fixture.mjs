// Loopback-only HTTP contract fixture. Real RLS and SQL run separately in test:db.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

const users = new Map();
const sessions = new Map();
const codes = new Map();
const encode = (object) => Buffer.from(JSON.stringify(object)).toString("base64url");

createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, "http://localhost");
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = raw ? JSON.parse(raw) : {};
  const finish = (data, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
  };
  if (pathname === "/") return finish({});
  if (req.headers.apikey !== "sb_publishable_fixture") return finish({}, 401);

  const start = (account) => {
    const { user } = account;
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const token = [encode({ alg: "HS256", typ: "JWT" }), encode({ sub: user.id, exp, jti: randomUUID() }), "dGVzdA"].join(".");
    sessions.set(token, account);
    finish({ access_token: token, refresh_token: randomUUID(), expires_in: 3600, token_type: "bearer", user });
  };

  if (pathname === "/auth/v1/signup") {
    const account = { user: { id: randomUUID(), email: body.email, aud: "authenticated" }, password: body.password };
    users.set(body.email, account);
    if (body.email.startsWith("confirm-")) {
      codes.set(body.email, account);
      return finish(account.user);
    }
    return start(account);
  }
  if (pathname === "/auth/v1/recover") {
    codes.set(body.email, users.get(body.email));
    return finish({});
  }
  if (pathname === "/auth/v1/token") {
    if (searchParams.get("grant_type") === "pkce") {
      const account = codes.get(body.auth_code);
      if (!account || !body.code_verifier) return finish({ message: "Invalid code" }, 400);
      codes.delete(body.auth_code);
      return start(account);
    }
    const account = users.get(body.email);
    if (account && account.password === body.password) return start(account);
    return finish({ code: "invalid_credentials", message: "Invalid login" }, 400);
  }
  const token = req.headers.authorization?.slice(7);
  const account = sessions.get(token);
  if (!account) return finish({ message: "Invalid session" }, 401);
  if (pathname === "/auth/v1/user") {
    if (req.method === "PUT") account.password = body.password;
    return finish(account.user);
  }
  if (pathname === "/auth/v1/logout") {
    sessions.delete(token);
    return finish({});
  }
  if (pathname === "/rest/v1/shops") return finish(account.shop ? [account.shop] : []);
  if (pathname === "/rest/v1/rpc/onboard_shop") {
    if (Object.keys(body).join() !== "shop_name") return finish({}, 400);
    account.shop ??= { id: randomUUID(), name: body.shop_name };
    return finish(account.shop.id);
  }
  if (account.shop && searchParams.get("shop_id") === "eq." + account.shop.id) return finish([]);
  finish({}, 404);
}).listen(3211, "127.0.0.1");
