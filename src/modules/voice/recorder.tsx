import { Dialog } from "@base-ui/react/dialog";
import { LoaderCircle, Mic, RotateCcw, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Snapshot } from "../transactions/domain";
import { seconds } from "./audio";
import { Meter } from "./meter";
import { extraction, transcriptLimit, type Recognized } from "./proposal";
import { record, toWav } from "./record";
import { resolve, type VoiceDraft } from "./resolve";
import { emptyWords, languages, recognitionAPI, type Language, type Words } from "./speech";

export type Entry = { kind: Recognized["kind"]; voice?: VoiceDraft };
const issues = {
  unclear: "I couldn’t hear a clear transaction. Check the items and amounts.",
  multiple: "Please enter just one transaction at a time.",
  unsupported: "Try one sale, purchase, repayment or expense.",
};
type Review = { text: string; clip?: Blob; warning?: string };
type Stage =
  | { name: "idle" | "request" | "finishing" }
  | { name: "listening"; stream: MediaStream; stop: () => void }
  | { name: "review" | "processing"; review: Review };

function LiveText({ words }: { words: Words }) {
  const box = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [words]);
  return (
    <>
      <p className="mt-4 mb-1 text-xs font-semibold text-muted-foreground">Live transcript</p>
      <p
        ref={box}
        className="max-h-36 min-h-20 overflow-y-auto text-lg leading-relaxed wrap-anywhere"
        aria-live="polite"
        aria-atomic="true"
      >
        {words.final}{" "}
        {words.interim && (
          <span
            aria-live="off"
            className="text-muted-foreground underline decoration-dotted underline-offset-4"
          >
            {words.interim}
          </span>
        )}
        {!words.final && !words.interim && (
          <span className="text-muted-foreground">
            {words.warning ? "No live text" : "Speak one transaction…"}
          </span>
        )}
      </p>
      {words.warning && (
        <p role="status" className="hint mt-2">
          {words.warning}
        </p>
      )}
    </>
  );
}

export function Recorder({ shop, edit }: { shop: Snapshot; edit: (entry: Entry) => void }) {
  const current = useRef<AbortController | null>(null);
  const [stage, setStage] = useState<Stage>({ name: "idle" });
  const [language, setLanguage] = useState<Language>("Hinglish");
  const [words, setWords] = useState(emptyWords);
  const [message, setMessage] = useState("");
  const canListen = typeof window !== "undefined" && !!recognitionAPI();

  function reset() {
    current.current?.abort();
    current.current = null;
    setStage({ name: "idle" });
    setWords(emptyWords);
    setMessage("");
  }
  useEffect(() => {
    function interrupt() {
      if (current.current) {
        reset();
        setMessage("Voice entry interrupted. Start again when ready.");
      }
    }
    function visibility() {
      if (document.hidden) interrupt();
    }
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", interrupt);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", interrupt);
      current.current?.abort();
    };
  }, []);

  async function start() {
    if (current.current) return;
    if (!navigator.onLine) return setMessage("Connect to the internet to use voice.");
    if (
      !navigator.mediaDevices?.getUserMedia ||
      (!canListen && (!window.MediaRecorder || !window.OfflineAudioContext))
    )
      return setMessage(
        "Recording needs a supported browser and a secure connection. Enter manually below.",
      );
    setMessage("");
    setStage({ name: "request" });
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    try {
      const { clip, words } = await record(signal, {
        language,
        ready: (stream, stop) => setStage({ name: "listening", stream, stop }),
        update: setWords,
        finishing: () => setStage({ name: "finishing" }),
      });
      if (signal.aborted) return;
      const text = [words.final, words.interim].join(" ").trim();
      const warning = !text
        ? clip
          ? "No live text. Send the recording or type what you said."
          : "Couldn’t capture speech. Type the transaction or start over."
        : words.warning ||
          (words.interim ? "Some words are provisional. Check the last phrase." : undefined);
      setStage({ name: "review", review: { text, clip, warning } });
      setWords(emptyWords);
    } catch (error) {
      if (signal.aborted) return;
      setStage({ name: "idle" });
      setWords(emptyWords);
      setMessage(
        error instanceof Error && error.name === "NotAllowedError"
          ? "Microphone access denied. Allow it in browser settings or enter manually."
          : "Recording failed. Check your microphone or enter manually.",
      );
    } finally {
      if (current.current === controller) current.current = null;
    }
  }

  async function prepare(review: Review, input: string | Blob) {
    if (
      current.current ||
      (typeof input === "string" && (!input.trim() || input.length > transcriptLimit))
    )
      return;
    if (!navigator.onLine) return setMessage("Connect to the internet to prepare a draft.");
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    setMessage("");
    setStage({ name: "processing", review });
    function retry(reason: string) {
      setMessage(reason);
      setStage({ name: "review", review });
    }
    try {
      const useAudio = typeof input !== "string";
      const body = useAudio ? await toWav(input) : JSON.stringify({ transcript: input.trim() });
      signal.throwIfAborted();
      const response = await fetch("/api/voice", {
        method: "POST",
        headers: { "Content-Type": useAudio ? "audio/wav" : "application/json", "X-Shop-Id": shop.shop },
        body,
        signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
      });
      if (signal.aborted) return;
      if (response.status === 429) return retry("Too many requests. Try again in a minute.");
      if (response.status === 403 && !shop.totals)
        return retry("Check shop access. Employees can record sales and repayments only.");
      if (response.status === 401 || response.status === 403)
        return retry("Check your sign-in and reopen your shop.");
      if (!response.ok) throw new Error();
      const { proposal } = extraction.parse(await response.json());
      if (signal.aborted) return;
      if (proposal.kind === "unrecognized") return retry(issues[proposal.reason]);
      if (!shop.totals && (proposal.kind === "purchase" || proposal.kind === "expense"))
        return retry("Only the owner can record purchases and expenses.");
      edit({ kind: proposal.kind, voice: resolve(proposal, shop) });
    } catch {
      if (!signal.aborted)
        retry("Couldn’t prepare a draft. Check the text, record again or enter manually.");
    } finally {
      if (current.current === controller) current.current = null;
    }
  }

  const busy = stage.name === "request" || stage.name === "finishing" || stage.name === "processing";
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2">
        <Dialog.Title className="text-xl font-bold">
          {stage.name === "review" ? "Review transcript" : "Voice entry"}
        </Dialog.Title>
        <Dialog.Close aria-label="Close" className="icon-button">
          <X />
        </Dialog.Close>
      </div>
      {message && (
        <p className="hint mb-3" role="alert">
          {message}
        </p>
      )}
      {stage.name === "idle" && (
        <>
          <Dialog.Description className="text-sm">
            {shop.totals
              ? "Speak one sale, purchase, expense or repayment."
              : "Speak one sale or repayment."}{" "}
            You’ll review it before saving.
          </Dialog.Description>
          {canListen ? (
            <fieldset className="my-4">
              <legend className="mb-2 text-sm font-semibold">Speaking language</legend>
              <div className="grid grid-cols-3 rounded-xl border p-1">
                {(Object.keys(languages) as Language[]).map((option) => (
                  <button
                    key={option}
                    aria-pressed={language === option}
                    onClick={() => setLanguage(option)}
                    className="min-h-11 rounded-lg text-sm font-semibold aria-pressed:bg-secondary aria-pressed:text-primary"
                  >
                    {option}
                  </button>
                ))}
              </div>
              {language === "Hinglish" && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Uses Hindi recognition. Check mixed words after recording.
                </p>
              )}
            </fieldset>
          ) : (
            <p className="hint my-4">
              Live transcription isn’t available here. Record a clip and send it to Gemini after you
              stop.
            </p>
          )}
          <p className="mb-4 text-sm text-muted-foreground">
            {canListen && "Your browser may send audio to its speech service while you talk. "}
            You choose what to send to Google Gemini. This app doesn’t save clips or transcripts.
          </p>
          <button className="save-entry flex w-full items-center justify-center gap-2" onClick={start}>
            <Mic size={18} />
            Start recording
          </button>
          <p className="mt-2 text-center text-xs text-muted-foreground">Up to {seconds} seconds</p>
        </>
      )}
      {stage.name === "listening" && (
        <>
          <Meter stream={stage.stream} />
          <LiveText words={words} />
          <div className="mt-4 flex gap-4">
            <button className="text-action" onClick={reset}>
              Cancel
            </button>
            <button
              className="save-entry flex flex-1 items-center justify-center gap-2"
              onClick={stage.stop}
            >
              <Square size={15} fill="currentColor" />
              Stop recording
            </button>
          </div>
        </>
      )}
      {busy && (
        <>
          <p role="status" className="hint flex items-center gap-3">
            <LoaderCircle size={18} className="motion-safe:animate-spin" />
            {stage.name === "request"
              ? "Waiting for microphone permission…"
              : stage.name === "finishing"
                ? "Finishing transcript…"
                : "Preparing your draft…"}
          </p>
          <button className="text-action mt-3" onClick={reset}>
            Cancel
          </button>
        </>
      )}
      {stage.name === "review" && (
        <>
          {stage.review.warning && (
            <p className="hint mb-3" role="status">
              {stage.review.warning}
            </p>
          )}
          <label className="block text-sm font-semibold">
            Transcript
            <textarea
              autoComplete="off"
              spellCheck={false}
              rows={4}
              placeholder="Type or correct what you said"
              className="mt-2 block w-full resize-y rounded-xl border bg-background p-3 text-base leading-relaxed font-normal"
              value={stage.review.text}
              onChange={(e) => {
                setMessage("");
                setStage({ name: "review", review: { clip: stage.review.clip, text: e.target.value } });
              }}
            />
          </label>
          {stage.review.text.length > transcriptLimit && (
            <p className="text-sm text-destructive" role="alert">
              Shorten the transcript to {transcriptLimit} characters.
            </p>
          )}
          <p className="my-3 text-sm text-muted-foreground">
            Gemini uses {stage.review.clip ? "either your text or the original audio" : "your text"} to
            prepare a draft. You confirm before saving.
          </p>
          <button
            className="save-entry w-full"
            disabled={!stage.review.text.trim() || stage.review.text.length > transcriptLimit}
            onClick={() => prepare(stage.review, stage.review.text)}
          >
            Prepare draft from text
          </button>
          {stage.review.clip && (
            <button
              className="mt-2 min-h-11 w-full rounded-xl bg-secondary px-3 text-sm font-semibold text-primary"
              onClick={() => {
                if (stage.review.clip) void prepare(stage.review, stage.review.clip);
              }}
            >
              Send original recording
            </button>
          )}
          <button className="text-action mt-2 gap-2" onClick={reset}>
            <RotateCcw size={15} />
            Start over
          </button>
        </>
      )}
      {(stage.name === "idle" || (stage.name === "review" && message)) && (
        <>
          <p className="mt-4 border-t pt-3 text-sm text-muted-foreground">Enter manually</p>
          <div className="grid grid-cols-2 gap-x-3">
            {(["sale", "purchase", "expense", "repayment"] as const)
              .filter((kind) => shop.totals || kind === "sale" || kind === "repayment")
              .map((kind) => (
                <button
                  key={kind}
                  className="text-action text-left capitalize"
                  onClick={() => edit({ kind })}
                >
                  {kind}
                </button>
              ))}
          </div>
        </>
      )}
    </>
  );
}
