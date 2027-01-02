import "server-only";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import type { Submission } from "@/modules/transactions/domain";

let connection: ReturnType<typeof postgres> | undefined;

function databaseTls() {
  // Scope the Supabase trust bundle to PostgreSQL. Keep peer and hostname checks on.
  const pem = process.env.KIRANA_DATABASE_CA?.trim().replace(/\\n/g, "\n");
  const path = join(process.cwd(), "supabase-ca.pem");
  const ca = pem || (existsSync(path) ? readFileSync(path, "utf8") : undefined);
  return { rejectUnauthorized: true, ...(ca ? { ca } : {}) };
}

function database() {
  if (connection) return connection;
  const url = process.env.KIRANA_DATABASE_URL;
  if (!url || !URL.canParse(url)) return null;
  const target = new URL(url);
  if (
    !/^postgres(ql)?:$/.test(target.protocol) ||
    !/^kirana_app(\.[a-z0-9]+)?$/.test(target.username) ||
    target.search ||
    target.hash
  )
    return null;
  const local = ["localhost", "127.0.0.1"].includes(target.hostname);
  const socket = local && process.env.KIRANA_TEST_SOCKET;
  connection = postgres(url, {
    max: 3,
    prepare: false,
    connect_timeout: 8,
    idle_timeout: 20,
    query_timeout: 15,
    ssl: local ? false : databaseTls(),
    ...(socket ? { path: socket } : {}),
    onnotice: () => {},
  });
  return connection;
}

export async function salePrices(actor: string, { shop, key, body }: Submission) {
  const sql = database();
  if (!sql || body.kind !== "sale") return null;
  const ids = [...new Set(body.lines.map((line) => line.product))];
  const [row] = await sql<
    { result: { retry: true } | { prices: Record<string, string | null> } }[]
  >`select private.sale_prices(${actor}::uuid,${shop}::uuid,${key}::uuid,${ids}::uuid[]) as result`;
  return row.result;
}

export async function commit(actor: string, { shop, key, body, source }: Submission) {
  const sql = database();
  if (!sql) return null;
  const command =
    source === "voice" ? sql`private.post_voice_transaction` : sql`private.post_transaction`;
  const [result] = await sql<{ receipt: string }[]>`
    select ${command}(${actor}::uuid, ${shop}::uuid, ${key}::uuid,
      ${JSON.stringify(body)}::text::jsonb) as receipt`;
  return result.receipt;
}

export async function pendingInvites(email: string) {
  const sql = database();
  if (!sql) return null;
  const [row] = await sql`select private.pending_invitations(${email}) as invites`;
  return row.invites;
}

export async function acceptInvite(actor: string, email: string, shop: string, invite: string) {
  const sql = database();
  if (!sql) return false;
  const [row] =
    await sql`select private.join_shop(${actor}::uuid,${email},${shop}::uuid,${invite}::uuid) as shop`;
  return row.shop === shop;
}
