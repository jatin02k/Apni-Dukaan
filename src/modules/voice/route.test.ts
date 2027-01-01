import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../../app/api/voice/route";
import { encode, maxBytes, rate } from "./audio";

const session = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/supabase", () => ({ shopSession: session }));
vi.mock("server-only", () => ({}));

const provider = vi.fn<typeof fetch>();
const shop = crypto.randomUUID();
const origin = "https://kirana.example";
function send(
  bytes: BodyInit = encode(new Float32Array(rate)),
  headers: Record<string, string> = {},
  signal?: AbortSignal,
) {
  return POST(
    new Request(origin + "/api/voice", {
      method: "POST",
      headers: {
        origin,
        host: "kirana.example",
        "x-shop-id": shop,
        "content-type": "audio/wav",
        ...headers,
      },
      body: bytes,
      signal,
    }),
  );
}
function model(output: unknown) {
  provider.mockResolvedValue(
    Response.json({
      candidates: [
        { content: { role: "model", parts: [{ text: JSON.stringify(output) }] }, finishReason: "STOP" },
      ],
    }),
  );
}
beforeEach(() => {
  vi.stubGlobal("fetch", provider);
  vi.stubEnv("APNI_DUKAAN_GEMINI_KEY", "synthetic");
  vi.stubEnv("GEMINI_MODEL", "gemini-3.5-flash-lite");
  session.mockResolvedValue({
    status: "ready",
    actor: crypto.randomUUID(),
    shop: { id: shop, name: "Never sent", role: "owner" },
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.useRealTimers();
});

describe("authenticated voice extraction", () => {
  it("withholds owner-only proposals from employees", async () => {
    session.mockResolvedValue({
      status: "ready",
      actor: crypto.randomUUID(),
      shop: { id: shop, role: "employee" },
    });
    model({ proposal: { kind: "expense", description: "Delivery", amount: "70" } });
    expect((await send()).status).toBe(403);
    model({ proposal: { kind: "repayment", customer: "Ravi", amount: "70" } });
    expect((await send()).status).toBe(200);
  });
  it("sends only the reviewed text through the structured Gemini request", async () => {
    const output = { proposal: { kind: "repayment", customer: "रवि", amount: "40" } };
    model(output);
    const transcript = "रवि ने 40 rupees वापस दिए";
    const response = await send(JSON.stringify({ transcript }), { "content-type": "application/json" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(output);
    const body = JSON.parse(String(provider.mock.calls[0][1]?.body));
    expect(body.contents[0].parts).toEqual([{ text: transcript }]);
    expect(body.tools).toBeUndefined();
    expect(body.generationConfig.responseJsonSchema.properties.proposal).toBeDefined();
  });
  it("rejects invalid, oversized or unauthorized transcripts before extraction", async () => {
    const headers = { "content-type": "application/json" };
    const valid = JSON.stringify({ transcript: "Paid 50" });
    expect((await send(valid, { ...headers, "x-shop-id": crypto.randomUUID() })).status).toBe(403);
    for (const input of [
      "{",
      JSON.stringify({ transcript: " " }),
      JSON.stringify({ transcript: "क".repeat(1501) }),
      JSON.stringify({ transcript: "expense", confirmed: true }),
      " ".repeat(6400) + valid,
    ]) {
      expect((await send(input, headers)).status).toBe(400);
    }
    expect(provider).not.toHaveBeenCalled();
  });
  it("uses the Gemini structured output API with audio and no shop records or tools", async () => {
    const output = { proposal: { kind: "expense", description: "Transport", amount: "23.50" } };
    model(output);
    const response = await send();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual(output);
    expect(provider).toHaveBeenCalledOnce();
    const [url, init] = provider.mock.calls[0];
    expect(String(url)).toContain("generativelanguage.googleapis.com");
    const body = JSON.parse(String(init?.body));
    expect(body.contents[0].parts[0].inlineData.mimeType).toBe("audio/wav");
    expect(body.generationConfig.responseJsonSchema.properties.proposal).toBeDefined();
    expect(body.tools).toBeUndefined();
    expect(init?.body).not.toContain(shop);
    expect(init?.body).not.toContain("Never sent");
  });
  it("denies foreign origins, wrong shops and unauthenticated requests before extraction", async () => {
    expect((await send(undefined, { origin: "https://foreign.example" })).status).toBe(403);
    expect((await send(undefined, { "x-shop-id": crypto.randomUUID() })).status).toBe(403);
    session.mockResolvedValue(null);
    expect((await send()).status).toBe(401);
    expect(provider).not.toHaveBeenCalled();
  });
  it("rejects unsupported containers, forged duration and oversized streams without trusting length", async () => {
    expect((await send(undefined, { "content-type": "audio/mpeg" })).status).toBe(415);
    const audio = encode(new Float32Array(rate));
    audio[24] = 0;
    expect((await send(audio)).status).toBe(400);
    expect((await send(new Uint8Array(42))).status).toBe(400);
    expect((await send(new Uint8Array(maxBytes + 2))).status).toBe(400);
    expect(() => encode(new Float32Array(rate * 31))).toThrow();
    expect(() => encode(new Float32Array(10))).toThrow();
    expect(provider).not.toHaveBeenCalled();
  });
  it("limits attempts per owner", async () => {
    for (let i = 0; i < 6; i++) expect((await send(new Uint8Array(1))).status).toBe(400);
    expect((await send()).status).toBe(429);
    expect(provider).not.toHaveBeenCalled();
  });
  it("rejects injected commands and never leaks model output", async () => {
    model({ proposal: { kind: "expense", amount: "8", description: "Secret", confirmed: true, shop } });
    const response = await send();
    expect(response.status).toBe(502);
    expect(await response.text()).toBe("");
  });
  it("times out provider calls without retry", async () => {
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementationOnce(() => AbortSignal.abort(new DOMException("Timeout", "TimeoutError")));
    try {
      expect((await send()).status).toBe(504);
      expect(timeout).toHaveBeenCalledWith(15000);
      expect(provider).not.toHaveBeenCalled();
    } finally {
      timeout.mockRestore();
    }
  });
  it("does not forward provider failures or retry a chargeable request", async () => {
    provider.mockRejectedValue(new Error("private recording"));
    const response = await send();
    expect(response.status).toBe(502);
    expect(await response.text()).toBe("");
    expect(provider).toHaveBeenCalledOnce();
  });
});
