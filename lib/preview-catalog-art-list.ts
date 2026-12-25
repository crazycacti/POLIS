export type CatalogArt = Record<string, string>;

const IMAGE_DATA = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;

export function parseCatalogArt(raw: unknown): CatalogArt | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entries = Object.entries(raw).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string" && IMAGE_DATA.test(entry[1]),
  );
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}
