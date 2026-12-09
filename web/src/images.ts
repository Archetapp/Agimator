/**
 * The images an `image` part draws (spec components §3.6), by name: the
 * bundle's generated images module registers every file in `images/` as a
 * data URL, and a host may register its own (a URL or a data URL).
 */
const urls = new Map<string, string>();

/** Adds or replaces images by name. */
export function registerImages(images: Record<string, string>): void {
  for (const [name, url] of Object.entries(images)) urls.set(name, url);
}

/** The URL registered for `name`, or undefined. */
export function imageUrl(name: string): string | undefined {
  return urls.get(name);
}
