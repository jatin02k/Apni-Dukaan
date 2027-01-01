import { shopSession } from "@/lib/server/supabase";
import { readAudio, readBounded } from "../../../modules/voice/audio";
import { transcriptInput } from "../../../modules/voice/proposal";
import { interpret } from "../../../modules/voice/gemini";

// A small, per-process burst limit. Never retain audio or proposal contents.
const usage = new Map<string, { until: number; count: number }>();
function allow(actor: string) {
  const now = Date.now();
  for (const [id, value] of usage) {
    if (value.until > now) break;
    usage.delete(id);
  }
  const item = usage.get(actor);
  if (item) return ++item.count <= 6;
  if (usage.size >= 10000) return false;
  usage.set(actor, { until: now + 60000, count: 1 });
  return true;
}

const headers = { "Cache-Control": "private, no-store" };
const fail = (status: number) => new Response(null, { status, headers });

async function readTranscript(request: Request) {
  const bytes = await readBounded(request, 6400);
  if (!bytes) return null;
  try {
    const json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return transcriptInput.parse(json).transcript;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (
    !origin ||
    !URL.canParse(origin) ||
    new URL(origin).host !== request.headers.get("host") ||
    (request.headers.has("sec-fetch-site") && request.headers.get("sec-fetch-site") !== "same-origin")
  )
    return fail(403);
  const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (type !== "audio/wav" && type !== "application/json") return fail(415);

  try {
    const session = await shopSession(true);
    if (!session) return fail(401);
    if (session.status !== "ready") return fail(503);
    if (!session.shop || session.shop.id !== request.headers.get("x-shop-id")) return fail(403);
    if (!allow(session.actor)) return fail(429);
    const input = type === "audio/wav" ? await readAudio(request) : await readTranscript(request);
    if (!input) return fail(400);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15000)]);
    try {
      signal.throwIfAborted();
      const result = await interpret(input, signal);
      if (session.shop.role !== "owner" && ["purchase", "expense"].includes(result.proposal.kind))
        return fail(403);
      return Response.json(result, { headers });
    } catch {
      // SDK errors can contain the original request or raw model response.
      return fail(signal.aborted ? 504 : 502);
    }
  } catch {
    return fail(503);
  }
}
