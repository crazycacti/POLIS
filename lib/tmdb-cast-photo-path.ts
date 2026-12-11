export const CAST_PHOTO_FILE = /^[A-Za-z0-9_-]{1,64}\.(?:jpg|jpeg|png|webp)$/;

export function castPhotoFileFromProfilePath(profilePath: string): string | null {
  const file = profilePath.startsWith("/") ? profilePath.slice(1) : profilePath;
  return CAST_PHOTO_FILE.test(file) ? file : null;
}
