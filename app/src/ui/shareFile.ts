import { store } from './runtime';

/**
 * The phone's share sheet with the file where it can; otherwise (or with `download`) download it. `copy` also puts the
 * text on the clipboard after a download (small files only, such as a macro's JSON).
 */
export async function shareFile(
  name: string,
  text: string,
  type: string,
  opts: { title: string; copy?: boolean; download?: boolean },
): Promise<void> {
  const file = new File([text], name, { type });
  if (opts.download) return downloadFile(file);
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: opts.title });
      return;
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return; // the user closed the sheet
  }
  downloadFile(file);
  let copied = false;
  if (opts.copy) {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      /* no clipboard permission: the file is enough */
    }
  }
  store.toast(`Saved ${name}${copied ? ' (the JSON is copied too)' : ''}`, 'ok');
}

/** Save the file straight to the phone's downloads (no share sheet). */
function downloadFile(file: File): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
