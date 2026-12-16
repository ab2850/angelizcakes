(function () {
  "use strict";

  const IMAGE_EXT_RE = /\.(apng|avif|bmp|gif|heic|heif|ico|jfif|jpe?g|png|svg|tiff?|webp)$/i;
  const MAX_RAW_INPUT_BYTES = 25 * 1024 * 1024;

  function isImageFile(file) {
    if (!file) return false;
    const mime = String(file.type || "").toLowerCase();
    if (mime.startsWith("image/")) return true;
    return IMAGE_EXT_RE.test(String(file.name || ""));
  }

  function replaceExtension(fileName, newExt) {
    const clean = String(fileName || "image").trim() || "image";
    const base = clean.replace(/\.[^/.]+$/, "");
    return `${base}.${newExt}`;
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") resolve(reader.result);
        else reject(new Error("Could not read optimized image."));
      };
      reader.onerror = () => reject(new Error("Could not read optimized image."));
      reader.readAsDataURL(blob);
    });
  }

  function canvasToBlob(canvas, mimeType, quality) {
    return new Promise(resolve => {
      try {
        canvas.toBlob(blob => resolve(blob || null), mimeType, quality);
      } catch (_err) {
        resolve(null);
      }
    });
  }

  async function decodeImageSource(file) {
    if (typeof window.createImageBitmap === "function") {
      try {
        const bitmap = await window.createImageBitmap(file);
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => {
            try { bitmap.close(); } catch (_e) {}
          }
        };
      } catch (_err) {
      }
    }

    const objectUrl = URL.createObjectURL(file);
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        const width = img.naturalWidth || img.width || 800;
        const height = img.naturalHeight || img.height || 800;
        resolve({
          source: img,
          width,
          height,
          cleanup: () => URL.revokeObjectURL(objectUrl)
        });
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error("This image format could not be decoded by your browser. Try converting it to JPG, PNG, or WebP."));
      };
      img.src = objectUrl;
    });
  }

  function drawScaled(source, width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context is unavailable.");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  async function encodeCanvas(canvas, quality) {
    let blob = await canvasToBlob(canvas, "image/webp", quality);
    if (blob && blob.type === "image/webp") {
      return { blob, mimeType: "image/webp", ext: "webp" };
    }
    blob = await canvasToBlob(canvas, "image/jpeg", quality);
    if (blob && blob.type === "image/jpeg") {
      return { blob, mimeType: "image/jpeg", ext: "jpg" };
    }
    blob = await canvasToBlob(canvas, "image/png");
    if (blob) {
      return { blob, mimeType: blob.type || "image/png", ext: "png" };
    }
    throw new Error("Could not encode image.");
  }

  async function optimizeImageFile(file, options = {}) {
    if (!isImageFile(file)) {
      throw new Error("Please select a valid image file.");
    }
    if (file.size > MAX_RAW_INPUT_BYTES) {
      throw new Error("Image file is too large (max 25 MB before optimization).");
    }

    const maxDimension = Number(options.maxDimension) || 1400;
    const maxBytes = Number(options.maxBytes) || 900 * 1024;
    const initialQuality = Number(options.quality) || 0.82;
    const minQuality = Number(options.minQuality) || 0.45;

    const decoded = await decodeImageSource(file);
    try {
      const scale = Math.min(1, maxDimension / Math.max(decoded.width, decoded.height));
      let targetW = Math.max(1, Math.round(decoded.width * scale));
      let targetH = Math.max(1, Math.round(decoded.height * scale));
      let quality = initialQuality;

      let canvas = drawScaled(decoded.source, targetW, targetH);
      let encoded = await encodeCanvas(canvas, quality);

      let attempts = 0;
      while (encoded.blob.size > maxBytes && attempts < 6) {
        attempts += 1;
        if (quality > minQuality) {
          quality = Math.max(minQuality, Number((quality - 0.12).toFixed(2)));
        } else {
          targetW = Math.max(320, Math.round(targetW * 0.8));
          targetH = Math.max(320, Math.round(targetH * 0.8));
          canvas = drawScaled(decoded.source, targetW, targetH);
        }
        encoded = await encodeCanvas(canvas, quality);
      }

      const outName = replaceExtension(file.name, encoded.ext);
      const optimizedFile = new File([encoded.blob], outName, {
        type: encoded.mimeType,
        lastModified: Date.now()
      });
      const dataUrl = await blobToDataUrl(encoded.blob);

      return {
        file: optimizedFile,
        blob: encoded.blob,
        dataUrl,
        mimeType: encoded.mimeType,
        width: canvas.width,
        height: canvas.height,
        originalSize: file.size,
        optimizedSize: encoded.blob.size
      };
    } finally {
      decoded.cleanup();
    }
  }

  window.angelizImageOptimizer = {
    isImageFile,
    optimizeImageFile,
    async optimizeToDataUrl(file, options) {
      const res = await optimizeImageFile(file, options);
      return res.dataUrl;
    },
    async optimizeToFile(file, options) {
      const res = await optimizeImageFile(file, options);
      return res.file;
    }
  };
})();
