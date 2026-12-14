import { AudioService } from './service';
import { assetRepository } from './adapters/asset-repository';
import { cloudProvider } from './adapters/cloud-provider';
import { BrowserTtsFallback } from './adapters/browser-fallback';
import { HtmlAudioPlayer } from './adapters/media-player';

// Importing is SSR safe; browser APIs are accessed only on a user-triggered play.
export const audioService = new AudioService({ repository: assetRepository, cloud: cloudProvider, player: new HtmlAudioPlayer(), browser: new BrowserTtsFallback() });
export { VOICES, DEFAULT_VOICE_ID } from './voices';
export type { AudioRequest, AudioAsset, AudioState } from './types';
