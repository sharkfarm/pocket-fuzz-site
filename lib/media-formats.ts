export const mediaTypes = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "application/pdf": ".pdf",
};

export const mediaUploadLimitGiB = 50;
export const mediaUploadLimit = mediaUploadLimitGiB * 1024 ** 3;

export type MediaUploadTicket = {
  id: string;
  partSize: number;
} & ({ url: string; partCount: 1 } | { url?: never; partCount: number });
