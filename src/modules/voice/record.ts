import { encode, rate, seconds } from "./audio";
import { listen, type Language, type Words } from "./speech";

export type Capture = { clip?: Blob; words: Words };
type Controls = {
  language: Language;
  ready: (stream: MediaStream, finish: () => void) => void;
  update: (words: Words) => void;
  finishing: () => void;
};

function audioBackup(stream: MediaStream) {
  if (!window.MediaRecorder || !window.OfflineAudioContext) return;
  try {
    const recorder = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    let timer: number | undefined;
    let finish: (value: Blob | undefined) => void;
    const clip = new Promise<Blob | undefined>((resolve) => {
      finish = resolve;
    });
    function discard() {
      clearTimeout(timer);
      recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
      if (recorder.state !== "inactive") recorder.stop();
      finish(undefined);
    }
    recorder.onerror = discard;
    recorder.ondataavailable = (event) => chunks.push(event.data);
    recorder.onstop = () => {
      if (timer === undefined) return discard();
      clearTimeout(timer);
      const blob = new Blob(chunks, { type: recorder.mimeType });
      finish(blob.size ? blob : undefined);
    };
    recorder.start();
    return {
      discard,
      stop() {
        if (recorder.state !== "inactive") {
          // A broken encoder must not prevent review of a valid transcript.
          timer = window.setTimeout(discard, 1500);
          recorder.stop();
        }
        return clip;
      },
    };
  } catch {
    return;
  } // Recognition can still work without MediaRecorder.
}

// Stop and the time limit both lead to local review. No upload occurs here.
export async function record(signal: AbortSignal, controls: Controls): Promise<Capture> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
  const release = () => stream.getTracks().forEach((track) => track.stop());
  const events = new AbortController();
  let timeout: number | undefined;
  let speech: ReturnType<typeof listen> | undefined;
  let backup: ReturnType<typeof audioBackup>;
  try {
    signal.throwIfAborted();
    const track = stream.getAudioTracks()[0];
    if (!track || track.readyState === "ended") throw new Error("No microphone");
    backup = audioBackup(stream);
    speech = listen(track, controls.language, controls.update);
    await new Promise<void>((resolve, reject) => {
      const interrupt = () => reject(new Error("Recording interrupted"));
      signal.addEventListener("abort", interrupt, { signal: events.signal });
      track.addEventListener("ended", interrupt, { signal: events.signal });
      timeout = window.setTimeout(resolve, seconds * 1000);
      controls.ready(stream, () => resolve());
    });
    signal.throwIfAborted();
    controls.finishing();
    const final = speech.stop();
    const audio = backup?.stop();
    release();
    const cancel = () => {
      speech?.abort();
      backup?.discard();
    };
    signal.addEventListener("abort", cancel, { signal: events.signal });
    const [words, clip] = await Promise.all([final, audio]);
    signal.throwIfAborted();
    return { words, clip };
  } finally {
    events.abort();
    clearTimeout(timeout);
    speech?.abort();
    backup?.discard();
    release();
  }
}

// Only decode if the owner explicitly chooses audio as the Gemini input.
export async function toWav(clip: Blob) {
  const context = new OfflineAudioContext(1, 1, rate);
  const audio = await context.decodeAudioData(await clip.arrayBuffer());
  // MediaRecorder may include a little codec padding at the time limit.
  return encode(audio.getChannelData(0).subarray(0, seconds * rate));
}
