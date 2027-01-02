import type { TurnImage } from "../history/validate";
import type { ChatMessage, UserContentPart } from "../llm/types";

/**
 * The photo's life inside ONE turn (Slice 25, spec §6.1/§6.2).
 *
 * The image lives in the tool loop's `messages` for exactly one turn, so every tool round resends
 * it (the model still sees the photo in round 2, which the spike confirmed). Before the history is
 * shaped and returned, `stripPhotoParts` replaces it with a fixed text marker: the stored and
 * returned histories are string-only, an image never reaches localStorage, the response body or
 * the usage log, and `deviceStore.ts` needs no format change (contract Amendments 1 and 2).
 */

/**
 * The fixed text that stands in for the photo in the stored history.
 *
 * Fixed rather than model-written (plan, Open decision 1): a description needs a second output
 * channel or a loop change. What the photo showed stays in the model's own answer, which remains
 * in the history. The prompt rules (promptRules.ts) teach the model what this marker means.
 */
export const PHOTO_HISTORY_MARKER = "[Foto — mit dieser Nachricht gesendet, nicht mehr verfügbar]";

/**
 * The user message as the HISTORY stores it: the marker, then the text on a new line, or the marker
 * alone for a photo without text.
 */
export function photoHistoryText(text: string): string {
  return text ? `${PHOTO_HISTORY_MARKER}\n${text}` : PHOTO_HISTORY_MARKER;
}

/**
 * The in-turn content of a photo message: a text part (omitted when the text is empty, because some
 * providers reject empty text parts) followed by the image part.
 */
export function photoUserContent(text: string, image: TurnImage): UserContentPart[] {
  const parts: UserContentPart[] = [];
  if (text) parts.push({ type: "text", text });
  parts.push({ type: "image", dataUrl: image.dataUrl });
  return parts;
}

/**
 * Replaces every user message whose content is a part array by photoHistoryText(<its text parts
 * joined by "\n">). String messages (and all other roles) pass through BY REFERENCE, so the common
 * no-photo case allocates nothing new and prefix stability (spec §6.2) is untouched.
 */
export function stripPhotoParts(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((message) => {
    if (message.role !== "user" || typeof message.content === "string") return message;
    const text = message.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n");
    return { role: "user", content: photoHistoryText(text) };
  });
}
