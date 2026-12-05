// The opening animation greets a browser once. People who sign in several
// times a day go straight to the form; the "Intro" button replays it.
import { localStore } from './brandStorage.js';

const KEY = 'ilbi_intro_seen';

export function shouldShowIntro(store = localStore) {
  try {
    return store.getItem(KEY) !== '1';
  } catch {
    return true;
  }
}

export function rememberIntroSeen(store = localStore) {
  try {
    store.setItem(KEY, '1');
  } catch {
    // Without storage the animation simply greets this browser again.
  }
}
