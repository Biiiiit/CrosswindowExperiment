function features(index: number) {
  return `popup=yes,width=520,height=720,left=${80 + index * 48},top=${60 + index * 40}`;
}

/**
 * Opens an app route (for example "/examples/webshop") in a small popup window.
 * `index` offsets the position so windows do not overlap. Returns the window
 * reference, which postMessage needs (the window is NOT opened with noopener).
 */
export function openPopup(path: string, index = 0): Window | null {
  const base = import.meta.env.BASE_URL.replace(/\/$/, ""); // "" locally, "/repo" on GitHub Pages
  return window.open(base + path, "_blank", features(index));
}

/** Opens a full URL, for example on another origin. */
export function openPopupAt(url: string, index = 0): Window | null {
  return window.open(url, "_blank", features(index));
}
