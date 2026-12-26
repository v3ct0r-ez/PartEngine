export interface ReleaseNotesSection {
  /** Empty for bullets that come before any heading. */
  title: string;
  items: string[];
}

/**
 * Parse the Markdown subset our CHANGELOG uses (### headings + "- " bullets,
 * wrapped lines included) into plain text, so the UI can render it without any
 * HTML. Anything else, HTML included, is ignored.
 */
export function parseReleaseNotes(markdown: string | null | undefined): ReleaseNotesSection[] {
  const sections: ReleaseNotesSection[] = [];
  let inItem = false;
  const current = () => {
    if (sections.length === 0) sections.push({ title: '', items: [] });
    return sections[sections.length - 1];
  };
  for (const line of (markdown ?? '').split(/\r?\n/)) {
    const heading = /^#{2,4}\s+(.+)$/.exec(line);
    const bullet = /^[-*]\s+(.+)$/.exec(line);
    if (heading) {
      sections.push({ title: plain(heading[1]), items: [] });
      inItem = false;
    } else if (bullet) {
      current().items.push(plain(bullet[1]));
      inItem = true;
    } else if (inItem && /^\s+\S/.test(line)) {
      const items = current().items;
      items[items.length - 1] += ` ${plain(line)}`;
    } else {
      inItem = false;
    }
  }
  return sections.filter((s) => s.items.length > 0);
}

/** Drop inline Markdown: bold, code, links. */
function plain(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .trim();
}
