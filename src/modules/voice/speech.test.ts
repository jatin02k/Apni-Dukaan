import { afterEach, expect, it, vi } from "vitest";
import { listen } from "./speech";

const track = {} as MediaStreamTrack;
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function fixture() {
  vi.stubGlobal("window", globalThis);
  const engine = {
    lang: "",
    start: vi.fn(),
    stop: vi.fn(),
    abort: vi.fn(),
    onend: null as null | (() => void),
    onresult: null as null | ((event: unknown) => void),
  };
  vi.stubGlobal(
    "SpeechRecognition",
    class {
      constructor() {
        return engine;
      }
    },
  );
  return engine;
}

it("uses Hindi recognition and removes interim words when the browser retracts them", async () => {
  const engine = fixture();
  const update = vi.fn();
  const speech = listen(track, "Hindi", update);
  expect(engine.lang).toBe("hi-IN");
  expect(engine.start).toHaveBeenCalledWith(track);
  const first = { 0: { transcript: "रवि ने" }, isFinal: true };
  engine.onresult?.({ results: [first, { 0: { transcript: "तीस" }, isFinal: false }] });
  expect(update).toHaveBeenLastCalledWith({ final: "रवि ने", interim: "तीस" });
  engine.onresult?.({ results: [first] });
  const words = speech.stop();
  engine.onend?.();
  expect(await words).toEqual({ final: "रवि ने", interim: "" });
});

it("keeps partial text when the recognizer hangs and ignores stale corrections", async () => {
  vi.useFakeTimers();
  const engine = fixture();
  const update = vi.fn();
  const speech = listen(track, "Hinglish", update);
  const emit = engine.onresult!;
  emit({ results: [{ 0: { transcript: "chai packet" }, isFinal: false }] });
  const final = speech.stop();
  await vi.advanceTimersByTimeAsync(1300);
  expect(await final).toMatchObject({ interim: "chai packet", warning: expect.any(String) });
  expect(engine.abort).toHaveBeenCalledOnce();
  update.mockClear();
  emit({ results: [{ 0: { transcript: "wrong" }, isFinal: true }] });
  expect(update).not.toHaveBeenCalled();
});

it("aborts recognition on cancel and detaches the browser callbacks", () => {
  const engine = fixture();
  const update = vi.fn();
  const speech = listen(track, "English", update);
  speech.abort();
  expect(engine.abort).toHaveBeenCalledOnce();
  expect(engine.onresult).toBeNull();
  expect(engine.onend).toBeNull();
  expect(update).not.toHaveBeenCalled();
});
