/**
 * Opens an app route (for example "/examples/webshop") in a small popup window.
 * `index` offsets the position so windows do not overlap.
 */
export function openPopup(path: string, index = 0) {
  const base = import.meta.env.BASE_URL.replace(/\/$/, ""); // "" locally, "/repo" on GitHub Pages
  const features = `popup=yes,width=520,height=720,left=${80 + index * 48},top=${60 + index * 40}`;
  window.open(base + path, "_blank", features);
}
