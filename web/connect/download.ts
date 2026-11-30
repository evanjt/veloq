// Hands the browser a file to save.

/** Saves `text` as a file called `name`; the browser's own download, with no request made. */
export function saveText(name: string, mime: string, text: string): void {
  saveBlob(name, new Blob([text], { type: mime }));
}

/** Saves `bytes` as a file called `name`, byte for byte, as a binary file such as a FIT course. */
export function saveBytes(name: string, mime: string, bytes: Uint8Array<ArrayBuffer>): void {
  saveBlob(name, new Blob([bytes], { type: mime }));
}

function saveBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
