import { useState } from 'preact/hooks';
import { blur } from './blur';
import { checkForUpdate, type UpdateCheck } from './updateNotice';
import { VERSION } from './version';

const RESULT: Record<UpdateCheck, string> = {
  current: 'You have the latest version.',
  found: 'A new version is ready: press Reload. Your game is saved first.',
  failed: 'Could not check. Are you online?',
};

/** The version being played and a button that asks the server for a newer one. */
export function UpdateCheckRow() {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true);
    setNote('Checking...');
    const result = await checkForUpdate(() => setNote('Found a new version, downloading...'));
    setNote(RESULT[result]);
    setBusy(false);
  };
  return (
    <>
      <h3>Version</h3>
      <p>
        Version {VERSION}{' '}
        <button disabled={busy} onClick={(e) => { blur(e); void check(); }}>Check for updates</button>
      </p>
      <p class="muted" role="status">{note}</p>
    </>
  );
}
