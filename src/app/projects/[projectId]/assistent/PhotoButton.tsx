"use client";

import { useRef } from "react";
import { Camera, X } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import styles from "./PhotoButton.module.css";

/** What the composer needs to show and drive the photo attachment (produced by usePhotoAttachment). */
export type PhotoSlot = {
  /** Thumbnail data URL of the attached photo, or null. */
  attached: string | null;
  /** A short German error to show next to the button, or null. */
  error: string | null;
  onChoose: (file: File) => void;
  onRemove: () => void;
};

/**
 * The composer's photo control (Slice 25, spec §8): a camera button that opens the file picker, or,
 * once a photo is attached, its thumbnail with an X that removes it.
 *
 * The file input is `accept="image/*"` and has NO `capture` attribute, so iOS offers camera AND
 * library. `value` is reset after every choice so picking the same file again fires `change` again.
 */
export function PhotoButton({ attached, error, onChoose, onRemove, disabled }: PhotoSlot & { disabled: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className={styles.wrap}>
      {attached ? (
        <button type="button" className={styles.button} aria-label="Foto entfernen" disabled={disabled} onClick={onRemove}>
          {/* eslint-disable-next-line @next/next/no-img-element -- next/image cannot optimise a data URL */}
          <img src={attached} alt="Foto" className={styles.thumb} />
          <span className={styles.remove}>
            <Icon icon={X} size={12} />
          </span>
        </button>
      ) : (
        <button type="button" className={styles.button} aria-label="Foto hinzufügen" disabled={disabled} onClick={() => inputRef.current?.click()}>
          <Icon icon={Camera} size={20} />
        </button>
      )}
      <input
        ref={inputRef}
        className={styles.input}
        type="file"
        accept="image/*"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Reset so choosing the same file again (after a removal) still fires onChange.
          event.target.value = "";
          if (file) onChoose(file);
        }}
      />
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}

/** The in-flight bubble's thumbnail (kept here so AssistantChat carries no photo CSS). */
export function PhotoThumbnail({ src }: { src: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- next/image cannot optimise a data URL
  return <img src={src} alt="Foto" className={styles.preview} />;
}
