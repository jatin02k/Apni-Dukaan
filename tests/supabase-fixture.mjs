// Loopback-only HTTP contract fixture. Real RLS and SQL run separately in test:db.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import postgres from "postgres";

// Only the disposable test:db cluster may be used by this HTTP adapter.
const socket = process.env.KIRANA_TEST_SOCKET;
const db = socket && postgres({ path:socket, user:"postgres", database:"postgres", ssl:false });
async function rpc(account, callback) {
  return db.begin(async sql => {
    await sql`set local role authenticated`;
    const claims = {sub:account.user.id, role:"authenticated", is_anonymous:false};
    await sql`select set_config('request.jwt.claims',${JSON.stringify(claims)},true)`;
    const [row] = await callback(sql);
    return row.result;
  });
}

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
    const account = { user: { id: randomUUID(), email: body.email, email_confirmed_at:new Date().toISOString(), aud: "authenticated" }, password: body.password };
    if (db) await db`insert into auth.users(id) values (${account.user.id})`;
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
  if (pathname === "/rest/v1/shops") {
    if(db) return finish(await rpc(account,sql=>sql`select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,
        'shop_memberships',jsonb_build_array(jsonb_build_object('role',m.role)))),'[]') result
        from public.shops s join public.shop_memberships m on m.shop_id=s.id`));
    return finish(account.shop ? [{...account.shop,shop_memberships:[{role:"owner"}]}] : []);
  }
  if (pathname === "/rest/v1/rpc/onboard_shop") {
    if (Object.keys(body).join() !== "shop_name") return finish({}, 400);
    const id = db ? await rpc(account, sql => sql`select public.onboard_shop(${body.shop_name}) as result`) : randomUUID();
    account.shop ??= { id, name: body.shop_name };
    return finish(account.shop.id);
  }
  if ((db || account.shop) && pathname === "/rest/v1/rpc/shop_snapshot") {
    if (db) return finish(await rpc(account, sql => sql`select public.shop_snapshot() as result`));
    return finish({shop:account.shop.id,today:new Date().toISOString().slice(0,10),
      totals:{sales:"0",received:"0",credit:"0",repayments:"0",purchases:"0",expenses:"0"},
      products:[], customers:[], entries:[]});
  }
  if (db && pathname === "/rest/v1/rpc/customer_balance") {
    return finish(await rpc(account, sql => sql`select public.customer_balance(${body.selected}) as result`));
  }
  if (db && pathname === "/rest/v1/rpc/shop_history") {
    return finish(await rpc(account, sql => sql`select public.shop_history(${body.page_offset},
      ${body.day_filter ?? null},${body.kind_filter ?? null},${body.product_filter ?? null},
      ${body.customer_filter ?? null},${body.actor_filter ?? null},${body.source_filter ?? null},${body.search_filter ?? null}) as result`));
  }
  if (account.shop && searchParams.get("shop_id") === "eq." + account.shop.id) return finish([]);
  finish({}, 404);
}).listen(3211, "127.0.0.1");
