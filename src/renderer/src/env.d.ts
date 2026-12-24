import type { QuillApi } from '../../preload/index';

declare global {
  interface Window {
    quill: QuillApi;
  }
}

