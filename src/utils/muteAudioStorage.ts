const DB_NAME = 'darshan_live_media_v1';
const STORE_NAME = 'mute_audio';
const CUSTOM_AUDIO_KEY = 'custom_mute_file';

export interface StoredAudioFile {
  name: string;
  type: string;
  blob: Blob;
}

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveCustomMuteAudio(file: File): Promise<void> {
  // Keep IndexedDB caching lightweight (<= 15 MB)
  if (file.size > 15 * 1024 * 1024) return;
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({ name: file.name, type: file.type, blob: file } satisfies StoredAudioFile, CUSTOM_AUDIO_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore storage errors
  }
}

export async function loadCustomMuteAudio(): Promise<StoredAudioFile | null> {
  try {
    const db = await openMediaDb();
    const result = await new Promise<StoredAudioFile | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(CUSTOM_AUDIO_KEY);
      req.onsuccess = () => resolve((req.result as StoredAudioFile | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}

export async function clearCustomMuteAudio(): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(CUSTOM_AUDIO_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // Ignore
  }
}

/**
 * Plays a gentle, resonant brass temple bell chime into the given destination AudioNode.
 */
export function triggerTempleBellChime(ctx: AudioContext, destination: AudioNode) {
  const now = ctx.currentTime;
  const partials = [
    { freq: 528, gain: 0.22, decay: 2.8 },
    { freq: 1056, gain: 0.11, decay: 2.1 },
    { freq: 1584, gain: 0.055, decay: 1.5 },
    { freq: 2112, gain: 0.028, decay: 1.1 },
  ];

  for (const p of partials) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(p.freq, now);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(p.gain, now + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0001, now + p.decay);

    osc.connect(g);
    g.connect(destination);
    osc.start(now);
    osc.stop(now + p.decay + 0.05);
  }
}
