"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Mic, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Snapshot } from "../transactions/domain";
import { Editor } from "../transactions/editor";
import { seconds } from "./audio";
import { record } from "./record";
import { extraction, type Recognized } from "./proposal";
import { resolve, type VoiceDraft } from "./resolve";

type Entry = { kind: Recognized["kind"]; voice?: VoiceDraft };
const issues = {
  unclear: "I couldn’t hear a clear transaction. Say the items and amounts again.",
  multiple: "Please record just one transaction at a time.",
  unsupported: "Try one sale, purchase, repayment or expense.",
};

function Recorder({ shop, edit }: { shop: Snapshot; edit: (entry: Entry) => void }) {
  const current = useRef<AbortController | null>(null);
  const finish = useRef<() => void>(null);
  const [stage, setStage] = useState<"idle" | "request" | "recording" | "processing">("idle");
  const [message, setMessage] = useState("");

  function cancel() {
    current.current?.abort();
    current.current = null;
    finish.current = null;
    setStage("idle");
  }
  useEffect(() => {
    function interrupt() {
      if (current.current) {
        cancel();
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
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !window.OfflineAudioContext)
      return setMessage("Recording needs a supported browser and a secure connection.");
    setMessage("");
    setStage("request");
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    let sending = false;
    try {
      const audio = await record(signal, (stop) => {
        finish.current = () => {
          setStage("processing");
          finish.current = null;
          stop();
        };
        setStage("recording");
      });
      signal.throwIfAborted();
      sending = true;
      const response = await fetch("/api/voice", {
        method: "POST",
        headers: { "Content-Type": "audio/wav", "X-Shop-Id": shop.shop },
        body: audio,
        signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
      });
      if (signal.aborted) return;
      if (response.status === 429) return setMessage("Too many recordings. Try again in a minute.");
      if (response.status === 401 || response.status === 403)
        return setMessage("Check your sign-in and reopen your shop.");
      if (!response.ok) throw new Error();
      const { proposal } = extraction.parse(await response.json());
      if (signal.aborted) return;
      if (proposal.kind === "unrecognized") return setMessage(issues[proposal.reason]);
      edit({ kind: proposal.kind, voice: resolve(proposal, shop) });
    } catch (error) {
      if (signal.aborted) return;
      if (sending) setMessage("Couldn’t prepare a draft. Try again or enter it manually.");
      else if (error instanceof Error && error.name === "NotAllowedError")
        setMessage("Microphone access denied. Allow it in browser settings or enter manually.");
      else
        setMessage("Recording failed. Check your microphone and stop within " + seconds + " seconds.");
    } finally {
      if (!signal.aborted) cancel();
    }
  }
  return (
    <>
      <div className="mb-3 flex items-center justify-between">
        <Dialog.Title className="text-xl font-bold">Voice entry</Dialog.Title>
        <Dialog.Close aria-label="Close" className="icon-button">
          <X />
        </Dialog.Close>
      </div>
      <Dialog.Description className="mb-4 text-sm">
        Speak one transaction in Hindi, Hinglish or English. Stop and send shares the clip with Google
        Gemini to prepare a draft. This app doesn’t store recordings.
      </Dialog.Description>
      {message && (
        <p className="hint mb-3" role="alert">
          {message}
        </p>
      )}
      <p className="mb-3 text-sm font-medium" role="status">
        {stage === "idle" && "Up to " + seconds + " seconds · You confirm before saving."}
        {stage === "request" && "Waiting for microphone permission…"}
        {stage === "recording" && "Recording… Stop within " + seconds + " seconds."}
        {stage === "processing" && "Preparing your draft…"}
      </p>
      {stage === "idle" ? (
        <>
          <button className="save-entry flex w-full items-center justify-center gap-2" onClick={start}>
            <Mic size={18} />
            Start recording
          </button>
          <p className="mt-5 text-sm text-muted-foreground">Enter manually</p>
          <div className="grid grid-cols-2 gap-x-3">
            {(["sale", "purchase", "expense", "repayment"] as const).map((kind) => (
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
      ) : (
        <div className="flex gap-4">
          <button className="text-action" onClick={cancel}>
            Cancel
          </button>
          {stage === "recording" && (
            <button
              className="save-entry flex flex-1 items-center justify-center gap-2"
              onClick={() => finish.current?.()}
            >
              <Square size={16} fill="currentColor" />
              Stop and send
            </button>
          )}
        </div>
      )}
    </>
  );
}

export function VoiceButton({ shop }: { shop: Snapshot }) {
  const [open, setOpen] = useState(false);
  const [entry, setEntry] = useState<Entry>();
  const [notice, setNotice] = useState("");
  function restart() {
    setEntry(undefined);
    setOpen(true);
  }
  return (
    <>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger className="voice" onClick={() => setNotice("")}>
          <span>
            <Mic size={27} />
          </span>
          Voice
        </Dialog.Trigger>
        {open && (
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-40 bg-[#122d23]/40" />
            <Dialog.Popup className="sheet">
              {notice ? (
                <>
                  <Dialog.Title className="text-xl font-bold">{notice}</Dialog.Title>
                  <Dialog.Close className="save-entry mt-4 w-full">Done</Dialog.Close>
                </>
              ) : (
                <Recorder
                  shop={shop}
                  edit={(value) => {
                    setOpen(false);
                    setEntry(value);
                  }}
                />
              )}
            </Dialog.Popup>
          </Dialog.Portal>
        )}
      </Dialog.Root>
      {entry && (
        <Editor
          shop={shop}
          start={{ kind: entry.kind }}
          voice={entry.voice}
          restart={restart}
          close={() => setEntry(undefined)}
          saved={(msg) => {
            setNotice(msg);
            restart();
          }}
        />
      )}
    </>
  );
}
