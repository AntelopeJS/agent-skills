export interface Note {
  id: string;
  text: string;
}

const notes = new Map<string, Note>();

export function saveNote(note: Note): void {
  notes.set(note.id, note);
}

export function findNote(id: string): Note | undefined {
  return notes.get(id);
}
