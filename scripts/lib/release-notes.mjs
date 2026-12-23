const startsBlock = (line) => /^\s*([-*+]\s|#{1,6}\s|\d+\.\s|[|>]|```)/.test(line);

export function logEntry(log, version) {
  const lines = log.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`- **v${version}**`));
  if (start < 0) return "";
  const length = lines.slice(start + 1).findIndex((line) => /^(- \*\*v|## )/.test(line));
  const entry = lines.slice(start, length < 0 ? undefined : start + 1 + length);
  entry[0] = entry[0].replace(/^- \*\*v[^*]+\*\*\s*(\([^)]*\))?\s*(—\s*)?/, "");
  let text = "";
  for (const raw of entry) {
    const line = raw.replace(/^ {2}/, "");
    if (!line.trim()) text = `${text.trimEnd()}\n\n`;
    else if (startsBlock(line)) text = `${text.trimEnd()}\n${line}`;
    else text += text && !/\s$/.test(text) ? ` ${line.trim()}` : line.trim();
  }
  return text.trim();
}

export function releaseNotes({ log, version, repository, server, zip, sha256, runUrl }) {
  const entry = logEntry(log, version)
    .replace(/\]\((?![a-z]+:|#|\/)([^)]+)\)/g, `](${server}/${repository}/blob/v${version}/$1)`)
    .split(/(`[^`]*`)/)
    .map((part) => (part.startsWith("`") ? part : part.replace(/(^|[^\w/.])@([\w-]+)/g, "$1`@$2`")))
    .join("");
  return [
    entry || `UPDATE.md has no entry for v${version}.`,
    "",
    `The attached \`${zip}\` is the file that was tested and approved in [this run](${runUrl}).`,
    `sha256 \`${sha256}\``,
  ].join("\n");
}

export function releaseTitle(subject, version) {
  const title = subject.replace(/\s*\(#\d+\)\s*$/, "").trim();
  return title === `v${version}` || title.startsWith(`v${version} `) ? title : `v${version}`;
}
