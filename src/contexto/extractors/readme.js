/** README da raiz e lista de outros documentos. O texto é do autor, não verificado. */
export function extractReadme({ files, read }) {
  const readme = files.find((f) => /^readme(\.(md|rst|txt))?$/i.test(f.path));
  const docs = files
    .filter((f) => f !== readme && /\.(md|rst)$/i.test(f.path) && (!f.path.includes('/') || /^docs?\//i.test(f.path)))
    .map((f) => f.path);
  const text = (readme ? read(readme.path) ?? '' : '')
    .replace(/^\uFEFF/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^\s*\[?!\[[^\]]*\]\([^)]*\)(\]\([^)]*\))?\s*$/gm, '') // badges e imagens
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { path: readme?.path ?? null, text, docs: docs.slice(0, 30) };
}
