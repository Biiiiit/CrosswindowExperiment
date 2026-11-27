/** Opens a same-origin route in a small popup window. `index` offsets the position so windows do not overlap. */
export function openPopup(path: string, index = 0) {
  const features = `popup=yes,width=520,height=720,left=${80 + index * 48},top=${60 + index * 40}`;
  window.open(path, "_blank", features);
}
