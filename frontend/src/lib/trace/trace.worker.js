import { traceImage } from "./trace.js";

self.onmessage = (e) => {
  const { id, image, options } = e.data;
  try {
    self.postMessage({ id, result: traceImage(image, options) });
  } catch (error) {
    self.postMessage({ id, error: String(error?.message ?? error) });
  }
};
