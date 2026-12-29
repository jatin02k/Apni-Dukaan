"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Mic } from "lucide-react";
import { useState } from "react";
import type { Snapshot } from "../transactions/domain";
import { Editor } from "../transactions/editor";
import { Recorder, type Entry } from "./recorder";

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
