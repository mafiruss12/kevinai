export interface PreparedAttachment {
  id: string;
  kind: 'image' | 'video';
  name: string;
  mimeType: string;
  previewUrl: string;
  frames: Array<{ mimeType: string; dataBase64: string }>;
}

export function resizeImageFile(file: File, maxDim = 1280, quality = 0.84): Promise<PreparedAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Impossible de lire le fichier image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format image non pris en charge.'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas indisponible.'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const mimeType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        const dataUrl = canvas.toDataURL(mimeType, quality);
        resolve({
          id: crypto.randomUUID(),
          kind: 'image',
          name: file.name,
          mimeType,
          previewUrl: dataUrl,
          frames: [{ mimeType, dataBase64: dataUrl.split(',')[1] || '' }],
        });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function extractVideoKeyframes(file: File, frameCount = 3, maxDim = 960): Promise<PreparedAttachment> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.src = objectUrl;

    const cleanup = () => {
      URL.revokeObjectURL(objectUrl);
    };

    video.onerror = () => {
      cleanup();
      reject(new Error('Impossible de décoder cette vidéo dans le navigateur.'));
    };

    video.onloadedmetadata = async () => {
      try {
        const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
        const timestamps = Array.from({ length: frameCount }, (_, i) =>
          Math.min(Math.max(0.05, (duration * (i + 0.5)) / frameCount), Math.max(0.05, duration - 0.05))
        );

        const vw = video.videoWidth || 640;
        const vh = video.videoHeight || 360;
        const scale = Math.min(1, maxDim / Math.max(vw, vh));
        const cw = Math.max(1, Math.round(vw * scale));
        const ch = Math.max(1, Math.round(vh * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas vidéo indisponible.');

        const frames: Array<{ mimeType: string; dataBase64: string }> = [];
        let previewUrl = '';

        for (const t of timestamps) {
          await new Promise<void>((res) => {
            const onSeeked = () => {
              video.removeEventListener('seeked', onSeeked);
              ctx.drawImage(video, 0, 0, cw, ch);
              const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
              if (!previewUrl) previewUrl = dataUrl;
              frames.push({ mimeType: 'image/jpeg', dataBase64: dataUrl.split(',')[1] || '' });
              res();
            };
            video.addEventListener('seeked', onSeeked);
            video.currentTime = t;
          });
        }

        cleanup();
        resolve({
          id: crypto.randomUUID(),
          kind: 'video',
          name: file.name,
          mimeType: 'image/jpeg',
          previewUrl,
          frames,
        });
      } catch (err) {
        cleanup();
        reject(err instanceof Error ? err : new Error('Extraction vidéo échouée.'));
      }
    };
  });
}

export async function svgToPngBlob(svgCode: string, width: number, height: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const svgBlob = new Blob([svgCode], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error('Canvas indisponible'));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(url);
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Conversion PNG impossible'));
      }, 'image/png');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Rendu SVG impossible'));
    };
    img.src = url;
  });
}
