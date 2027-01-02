"use client";

import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { ArrowUp } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { MAX_USER_MESSAGE_CHARS } from "@/lib/agent/config";
import { PhotoButton, type PhotoSlot } from "./PhotoButton";
import styles from "./Composer.module.css";

type ComposerProps = {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  /** True while a request is in flight: nothing can be sent twice (plan Review Focus 5). */
  disabled: boolean;
  /** The photo attachment (Slice 25); absent = no photo button. */
  photo?: PhotoSlot;
};

/**
 * The chat's text field and send button, fixed at the bottom of the screen (spec §8).
 *
 * A controlled component: the text lives in AssistantChat, because a failed send must put the text
 * BACK into the field (§6.1). The photo button (Slice 25) sits left of the field; the mic
 * button (Slice 26) joins it later.
 */
export function Composer({ value, onChange, onSend, disabled, photo }: ComposerProps) {
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  // A photo alone is a message (plan Open decision 2): the text may be empty when one is attached.
  const canSend = !disabled && (value.trim().length > 0 || Boolean(photo?.attached));

  // Auto-grow: reset the height, then size the field to its content. A layout effect so the field
  // never paints at the wrong height for a frame. The CSS max-height caps it, after which it scrolls.
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [value]);

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter is a newline. `isComposing` guards IME input: the Enter that commits
    // a composed character must not send the half-finished message.
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSend) onSend();
    }
  }

  return (
    <div className={styles.composer}>
      {photo && <PhotoButton {...photo} disabled={disabled} />}
      <textarea
        ref={fieldRef}
        className={styles.input}
        aria-label="Nachricht"
        placeholder="Nachricht an den Assistenten"
        rows={1}
        maxLength={MAX_USER_MESSAGE_CHARS}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
      />
      <button type="button" className={styles.send} aria-label="Senden" disabled={!canSend} onClick={onSend}>
        <Icon icon={ArrowUp} size={18} />
      </button>
    </div>
  );
}
