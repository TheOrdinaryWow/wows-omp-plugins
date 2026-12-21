import { validId } from "#src/documents.ts";

export function parseAdrLink(url: string): string | undefined {
  const match = /^adr:(ADR-\d{4,})$/.exec(url);
  return match && match[0] === url && match[1] && validId(match[1], "adr") ? match[1] : undefined;
}
