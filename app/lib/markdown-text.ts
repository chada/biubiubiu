/** Markdown reduced to plain text for one-line previews (inbox rows). */
export function stripMarkdown(text: string): string {
  return text
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("```"))
    .map((line) =>
      line
        .replace(/^\s{0,3}#{1,6}\s+/, "")
        .replace(/^\s*>\s?/, "")
        .replace(/^\s*(?:[-*+]|\d+\.)\s+/, "")
        .replace(/!?\[([^\]]+)\]\([^)\s]+\)/g, "$1")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/__([^_]+)__/g, "$1")
        .replace(/~~([^~]+)~~/g, "$1")
        .replace(/\*([^*]+)\*/g, "$1")
        .replace(/(^|\W)_([^_]+)_(?=\W|$)/g, "$1$2")
        .trim(),
    )
    .filter(Boolean)
    .join(" ");
}
