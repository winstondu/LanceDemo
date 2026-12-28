/**
 * Browsers without a built-in BarcodeDetector (Safari, Firefox, Chrome on some desktops) decode
 * with the ZXing WebAssembly module that expo-camera brings along. By default it downloads that
 * module from a public CDN; this points it at the copy bundled with the app instead.
 */
import { Asset } from "expo-asset";
import { setZXingModuleOverrides } from "barcode-detector";

let prepared = false;
export function prepareQrDecoder(): void {
  if (prepared) return;
  prepared = true;
  const wasm = Asset.fromModule(require("zxing-wasm/reader/zxing_reader.wasm")).uri;
  setZXingModuleOverrides({ locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasm : prefix + path) });
}
