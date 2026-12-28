import { afterEach, expect, it, vi } from "vitest";
import { record } from "./record";
import { seconds } from "./audio";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function microphone() {
  const track = { stop: vi.fn(), addEventListener: vi.fn() };
  const getUserMedia = vi
    .fn()
    .mockResolvedValue({ getTracks: () => [track], getAudioTracks: () => [track] });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  return track;
}

it("releases a microphone granted after the owner closed the dialog", async () => {
  const track = microphone();
  const controller = new AbortController();
  const ready = vi.fn();
  const recording = record(controller.signal, ready);
  controller.abort();
  await expect(recording).rejects.toMatchObject({ name: "AbortError" });
  expect(ready).not.toHaveBeenCalled();
  expect(track.stop).toHaveBeenCalled();
});

it("discards a recording at the time limit without sending it", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  const track = microphone();
  const stop = vi.fn();
  vi.stubGlobal(
    "MediaRecorder",
    class {
      start() {}
      stop = stop;
    },
  );
  const recording = record(new AbortController().signal, vi.fn());
  const rejected = expect(recording).rejects.toThrow("Recording limit reached");
  await vi.advanceTimersByTimeAsync(seconds * 1000);
  await rejected;
  expect(track.stop).toHaveBeenCalled();
  expect(stop).toHaveBeenCalledOnce();
});
