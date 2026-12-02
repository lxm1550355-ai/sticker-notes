import type { StickerApi } from '../preload/index';

declare global {
  interface Window {
    stickerApi: StickerApi;
  }
}

export {};
