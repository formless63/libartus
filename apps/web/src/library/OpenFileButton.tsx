import { useId, useRef, useState } from "react";
import { detectMimeFromFilename, FILE_INPUT_ACCEPT } from "../lib/detectMime";

export interface OpenFileButtonProps {
  readonly onOpen: (file: File, mime: string) => void;
}

/**
 * Open-file button (SPEC §8/M1-6): accepts epub/cbz/pdf/mobi/azw3/fb2, sniffs
 * the MIME from the filename (`@libartus/engine`'s own extension map — see
 * `lib/detectMime`), and hands both up so the reader route can call
 * `createEngine(mime, …)`. This is the entire library screen at this
 * milestone; the virtualized grid is a later task.
 */
export function OpenFileButton({ onOpen }: OpenFileButtonProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const mime = detectMimeFromFilename(file.name);
    if (!mime) {
      setError(`Unrecognized file type: ${file.name}`);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    setError(null);
    onOpen(file, mime);
    if (inputRef.current) inputRef.current.value = "";
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <label
        htmlFor={inputId}
        className="inline-block cursor-pointer rounded border border-[var(--ep-border)] px-4 py-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--ep-accent)]"
      >
        Open book…
      </label>
      <input
        id={inputId}
        ref={inputRef}
        type="file"
        accept={FILE_INPUT_ACCEPT}
        onChange={handleChange}
        className="ep-visually-hidden-input"
      />
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
