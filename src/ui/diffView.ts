/**
 * Escape HTML special characters before rendering diff lines.
 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Render unified diff text into colored HTML lines.
 */
export function renderDiffLines(diffText: string): string {
  if (!diffText) return '<div class="empty-state">No changes</div>';
  return diffText
    .split(/\r?\n/)
    .map((line) => {
      let cls = 'diff-line';
      if (line.startsWith('+') && !line.startsWith('+++')) cls += ' diff-add';
      else if (line.startsWith('-') && !line.startsWith('---')) cls += ' diff-del';
      else if (line.startsWith('@@')) cls += ' diff-hunk';
      return `<div class="${cls}">${escapeHtml(line || ' ')}</div>`;
    })
    .join('');
}
