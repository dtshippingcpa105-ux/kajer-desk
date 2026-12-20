// Keep the reason counts with the temporary batch, never the names in the URL.
export function selectSharedFiles(files) {
  const selected = [];
  const counts = { total: files.length, invalid: 0, large: 0, limit: 0 };
  let bytes = 0;
  for (const file of files) {
    if (!file.size || !/^(?:image\/(?:jpeg|png|webp|gif|heic|heif|avif)|application\/pdf)$|\.(?:jpe?g|png|webp|gif|heic|heif|avif|pdf)$/i.test(file.type || file.name)) {
      counts.invalid++;
    } else if (file.size > 40_000_000 || bytes + file.size > 80_000_000) {
      counts.large++;
    } else if (selected.length >= 30) {
      counts.limit++;
    } else {
      bytes += file.size;
      selected.push(file);
    }
  }
  return { files: selected, counts };
}
