import { serializeSave, type SaveFile } from '../storage';
import { installedApp, isIos } from './platform';

/**
 * Hands the save to the player as a file; true once it has gone somewhere. Must be called straight from a click: the
 * share sheet used by iPhone and iPad web apps (which ignore ordinary downloads) opens only then.
 */
export async function downloadSave(save: SaveFile): Promise<boolean> {
  const text = serializeSave(save);
  const filename = `${save.name.replace(/[^\w-]+/g, '_') || 'conquest-save'}.json`;
  if (isIos(navigator) && installedApp() && typeof navigator.share === 'function') {
    const files = [new File([text], filename, { type: 'application/json' })];
    if (navigator.canShare?.({ files }) ?? false) {
      try {
        await navigator.share({ files });
        return true;
      } catch (e) {
        // Closing the share sheet is not a failure.
        if ((e as Error).name !== 'AbortError') window.alert(`Export failed: ${(e as Error).message}`);
        return false;
      }
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export function pickFileText(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => resolve(input.files?.[0] ? await input.files[0].text() : null);
    input.click();
  });
}
