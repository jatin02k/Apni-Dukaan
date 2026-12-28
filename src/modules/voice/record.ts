import { encode, rate, seconds } from "./audio";

// Only Stop and send resolves with audio. Closing, a lost track, or a timeout
// discards the clip, including when permission arrives after cancellation.
export async function record(signal: AbortSignal, ready: (finish: () => void) => void) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
  const release = () => stream.getTracks().forEach((track) => track.stop());
  try {
    signal.throwIfAborted();
    const recorder = new MediaRecorder(stream);
    const clip = await new Promise<Blob>((resolve, reject) => {
      const chunks: Blob[] = [];
      let sending = false;
      const timeout = window.setTimeout(() => fail("Recording limit reached"), seconds * 1000);
      function cleanup() {
        clearTimeout(timeout);
        signal.removeEventListener("abort", cancel);
        if (recorder.state !== "inactive") recorder.stop();
        release();
      }
      function fail(reason: string) {
        cleanup();
        reject(new Error(reason));
      }
      const cancel = () => fail("Interrupted");
      signal.addEventListener("abort", cancel, { once: true });
      stream
        .getAudioTracks()
        .forEach((track) => track.addEventListener("ended", cancel, { once: true }));
      recorder.onerror = cancel;
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = () => {
        if (!sending) return cancel();
        resolve(new Blob(chunks, { type: recorder.mimeType }));
      };
      try {
        recorder.start();
        ready(() => {
          sending = true;
          cleanup();
        });
      } catch {
        cancel();
      }
    });
    signal.throwIfAborted();
    const context = new OfflineAudioContext(1, 1, rate);
    const audio = await context.decodeAudioData(await clip.arrayBuffer());
    signal.throwIfAborted();
    return encode(audio.getChannelData(0));
  } finally {
    release();
  }
}
