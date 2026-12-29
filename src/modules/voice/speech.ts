// Web Speech supports one language tag per recognizer. For Hinglish, start
// with Hindi (India) and keep the original recording available for mixed speech.
export const languages = { Hindi: "hi-IN", Hinglish: "hi-IN", English: "en-IN" };
export type Language = keyof typeof languages;
export type Words = { final: string; interim: string; warning?: string };
export const emptyWords: Words = { final: "", interim: "" };

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: SpeechRecognitionResultList }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(track?: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
}
type Constructor = new () => Recognition;
export function recognitionAPI() {
  const browser = window as Window & {
    SpeechRecognition?: Constructor;
    webkitSpeechRecognition?: Constructor;
  };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

export function listen(track: MediaStreamTrack, language: Language, update: (words: Words) => void) {
  let recognition: Recognition | undefined;
  let words = emptyWords;
  let stopping = false;
  let ended = false;
  let timer: number | undefined;
  let settle: (value: Words) => void;
  const done = new Promise<Words>((resolve) => {
    settle = resolve;
  });
  function end(warning?: string, abort = false) {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    if (recognition) {
      recognition.onresult = recognition.onerror = recognition.onend = null;
      if (abort) {
        try {
          recognition.abort();
        } catch {
          /* Already disconnected. */
        }
      }
    }
    if (warning) {
      words = { ...words, warning };
      update(words);
    }
    settle(words);
  }
  const unavailable = "Live text unavailable. Check your options after stopping.";
  const partial = "Live text stopped early. Check for missing words.";
  try {
    const API = recognitionAPI();
    if (!API) end(unavailable);
    else {
      const engine = new API();
      recognition = engine;
      engine.lang = languages[language];
      engine.interimResults = true;
      engine.continuous = true;
      engine.onresult = ({ results }) => {
        if (ended) return;
        // The event contains the whole session. Interim slots can be revised
        // or removed, so never append the previous hypothesis.
        const final: string[] = [],
          interim: string[] = [];
        for (const result of Array.from(results)) {
          const text = result[0]?.transcript.trim();
          if (text) (result.isFinal ? final : interim).push(text);
        }
        words = { final: final.join(" "), interim: interim.join(" ") };
        update(words);
      };
      engine.onerror = ({ error }) =>
        end(
          error === "not-allowed" || error === "service-not-allowed"
            ? "Speech recognition blocked. Check your browser settings."
            : words.final || words.interim
              ? partial
              : unavailable,
          true,
        );
      engine.onend = () => end(stopping ? undefined : partial);
      engine.start(track);
    }
  } catch {
    end(unavailable, true);
  }

  return {
    stop() {
      if (!ended && !stopping) {
        stopping = true;
        // Allow final corrections after Stop, but never let a late event
        // overwrite the text once the owner starts editing.
        timer = window.setTimeout(() => end(partial, true), 1200);
        try {
          recognition?.stop();
        } catch {
          end(partial, true);
        }
      }
      return done;
    },
    abort() {
      end(undefined, true);
    },
  };
}
