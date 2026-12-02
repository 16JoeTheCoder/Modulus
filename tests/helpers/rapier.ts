import RAPIER from '@dimforge/rapier3d-compat';

let rapierInitPromise: Promise<typeof RAPIER> | null = null;

/**
 * Initializes @dimforge/rapier3d-compat WASM once per Vitest worker thread.
 */
export async function initRapier(): Promise<typeof RAPIER> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init().then(() => RAPIER);
  }
  return rapierInitPromise;
}
