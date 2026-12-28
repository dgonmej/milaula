/*
 * Records the microphone (ML-15) and gives a file that is heard everywhere: M4A where the browser can write it, and
 * if not (Firefox, some Chrome), WAV made here from what it does record. Nothing leaves the browser.
 */
import { ApiError } from './api.ts';

const M4A = 'audio/mp4;codecs=mp4a.40.2';
/** Plenty for a voice, and a third of the size of a CD */
const WAV_RATE = 22_050;

export const canRecord = () => typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

const REASONS: Record<string, string> = {
  NotAllowedError: 'No hay permiso para usar el micrófono. Actívalo para esta página en los ajustes del navegador y prueba otra vez.',
  NotFoundError: 'No se encuentra ningún micrófono.',
  NotReadableError: 'No se puede usar el micrófono. Puede que lo tenga otro programa.',
};

/** Asks for the microphone; the error it throws is already for the user */
export async function openMicrophone() {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (error) {
    throw new ApiError(REASONS[(error as Error).name] ?? 'No se ha podido usar el micrófono. Prueba otra vez.', 0);
  }
}

export const closeMicrophone = (stream: MediaStream) => stream.getTracks().forEach((track) => track.stop());

/** Starts at once. sound: what has been recorded, once it stops, by itself too (the microphone is unplugged) */
export function startRecording(stream: MediaStream) {
  const direct = MediaRecorder.isTypeSupported(M4A);
  const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 96_000, ...(direct && { mimeType: M4A }) });
  const pieces: Blob[] = [];
  const sound = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = ({ data }) => pieces.push(data);
    recorder.onerror = () => reject(new ApiError('Se ha cortado la grabación. Prueba otra vez.', 0));
    recorder.onstop = () => {
      // At once: the browser shows that it is in use
      closeMicrophone(stream);
      const recorded = new Blob(pieces, { type: direct ? 'audio/mp4' : recorder.mimeType });
      if (recorded.size === 0) reject(new ApiError('No se ha grabado nada. Prueba otra vez.', 0));
      else resolve(direct ? recorded : toWav(recorded));
    };
  });
  recorder.start();
  return { sound, stop: () => recorder.state !== 'inactive' && recorder.stop() };
}

async function toWav(recorded: Blob) {
  try {
    // Decoding for a context also takes the sound to its rate
    const sound = await new OfflineAudioContext(1, 1, WAV_RATE).decodeAudioData(await recorded.arrayBuffer());
    return wav(sound);
  } catch {
    throw new ApiError('No se ha podido preparar la grabación. Prueba otra vez.', 0);
  }
}

/** One channel, 16 bits */
function wav(sound: AudioBuffer) {
  const channels = Array.from({ length: sound.numberOfChannels }, (_, i) => sound.getChannelData(i));
  const bytes = sound.length * 2;
  const view = new DataView(new ArrayBuffer(44 + bytes));
  const text = (at: number, letters: string) => [...letters].forEach((letter, i) => view.setUint8(at + i, letter.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + bytes, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sound.sampleRate, true);
  view.setUint32(28, sound.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, bytes, true);
  for (let i = 0; i < sound.length; i++) {
    const value = channels.reduce((sum, channel) => sum + channel[i]!, 0) / channels.length;
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, value)) * 0x7fff, true);
  }
  return new Blob([view], { type: 'audio/wav' });
}
