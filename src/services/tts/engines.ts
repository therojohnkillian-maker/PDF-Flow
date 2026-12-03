/**
 * Keeps at most one downloadable voice model in memory (Kokoro, Piper or Kitten). An iPhone can close
 * the app when two are loaded at once. Downloads stay saved on the device; only memory is freed.
 */
import { kokoro } from './kokoroClient';
import { kitten, piper } from './neuralClient';

export type ModelEngine = 'kokoro' | 'piper' | 'kitten';

export function keepOnly(engine: ModelEngine | null) {
  if (engine !== 'kokoro') kokoro.unload();
  if (engine !== 'piper') piper.unload();
  if (engine !== 'kitten') kitten.unload();
}
