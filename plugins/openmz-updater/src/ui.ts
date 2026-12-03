import { detectUpdaterEnvironment } from './ui/env.ts';
import { attachUpdaterToSceneTitle } from './ui/scene-title.ts';

export function setupUpdater(manifestUrl?: string): void {
  const env = detectUpdaterEnvironment(manifestUrl);
  if (!env) {
    return;
  }
  attachUpdaterToSceneTitle(env);
}
