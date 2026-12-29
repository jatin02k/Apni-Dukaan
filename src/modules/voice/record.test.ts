import { afterEach, expect, it, vi } from "vitest";
import { record } from "./record";
import { seconds } from "./audio";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function microphone() {
  const track = { stop: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() };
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
  const recording = record(controller.signal, {
    language: "Hindi",
    ready,
    update: vi.fn(),
    finishing: vi.fn(),
  });
  controller.abort();
  await expect(recording).rejects.toMatchObject({ name: "AbortError" });
  expect(ready).not.toHaveBeenCalled();
  expect(track.stop).toHaveBeenCalled();
});

it("stops at the time limit for local review without sending anything", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  const track = microphone();
  vi.stubGlobal("OfflineAudioContext", class {});
  const stop = vi.fn();
  const upload = vi.fn();
  vi.stubGlobal("fetch", upload);
  vi.stubGlobal(
    "MediaRecorder",
    class {
      state = "inactive";
      ondataavailable?: (event: { data: Blob }) => void;
      onstop?: () => void;
      start() {
        this.state = "recording";
      }
      stop() {
        stop();
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["fixture"]) });
        this.onstop?.();
      }
    },
  );
  const recording = record(new AbortController().signal, {
    language: "English",
    ready: vi.fn(),
    update: vi.fn(),
    finishing: vi.fn(),
  });
  await vi.advanceTimersByTimeAsync(seconds * 1000);
  expect((await recording).clip?.size).toBe(7);
  expect(upload).not.toHaveBeenCalled();
  expect(track.stop).toHaveBeenCalled();
  expect(stop).toHaveBeenCalledOnce();
});
