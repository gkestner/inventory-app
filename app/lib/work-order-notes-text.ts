// JSON autosaves use LF; browsers encode form text fields with CRLF. Treat
// those representations as the same text without trimming any user content.
export function normalizeWorkOrderNotes(notes: string): string {
  return notes.replace(/\r\n?/g, "\n");
}
