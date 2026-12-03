import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

import { type ReaderModule, createQrReader, loadQrModule } from './qr-reader';

// The QR reader with the WASM module the build serves from this origin (D208). Loaded at startup
// with the rest of the app's code and WebAssembly, before the first unlock (D142, D334).

const MODULE: ReaderModule = {
  locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
};

export const readQr = createQrReader(MODULE);

/** Compiles the reader's WASM; the start screen waits for it (D191, D334). */
export async function preloadQr(): Promise<void> {
  await loadQrModule(MODULE);
}
