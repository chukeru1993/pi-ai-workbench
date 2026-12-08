"use client";

import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./dialog.tsx";

export interface ImagePreview {
  src: string;
  alt?: string;
}

/**
 * In-app image lightbox. Chrome blocks top-level navigation to `data:` URLs, so
 * every image preview in the app opens this Dialog instead of a new tab.
 */
export function ImageLightbox({
  preview,
  onClose,
}: {
  preview: ImagePreview | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={Boolean(preview)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-5xl bg-card p-2">
        <DialogHeader>
          <DialogTitle className="sr-only">查看图片</DialogTitle>
        </DialogHeader>
        {preview && (
          <img
            src={preview.src}
            alt={preview.alt ?? ""}
            className="max-h-[80vh] w-full rounded object-contain"
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
