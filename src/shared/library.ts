import type { ChatMessage } from './types';

/** What the panel learns about a video from its page, kept so the history can name it later. */
export interface VideoMeta { title: string; channel: string; duration: number }
/** One video in the history: anything Cue was asked about or quizzed on. */
export interface LibraryEntry {
  id: string;
  title: string;
  channel: string;
  /** Seconds; 0 when unknown. */
  duration: number;
  /** When Cue last had the video open, in ms since the epoch; 0 for videos opened before that was recorded. */
  opened: number;
  /** The questions asked, oldest first. */
  questions: string[];
  answers: string[];
  quiz: { total: number; answered: number; correct: number; done: boolean } | null;
}
export type LibrarySort = 'recent' | 'oldest' | 'title' | 'channel' | 'questions';
export const librarySorts: { value: LibrarySort; label: string }[] = [
  { value: 'recent', label: 'Recently opened' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'title', label: 'Title' },
  { value: 'channel', label: 'Channel' },
  { value: 'questions', label: 'Most questions' },
];
export const isLibrarySort = (value: unknown): value is LibrarySort => librarySorts.some(sort => sort.value === value);

/** Per-video storage keys are `<kind>:<videoId>`. These kinds are kept, pruned and deleted together. */
export const videoKinds: readonly string[] = ['chat', 'checkpoint', 'quiz', 'draft', 'quiz-drafts', 'view', 'meta'];
export function videoKey(key: string): { kind: string; id: string } | null {
  const cut = key.indexOf(':');
  if (cut <= 0 || !videoKinds.includes(key.slice(0, cut))) return null;
  return { kind: key.slice(0, cut), id: key.slice(cut + 1) };
}

const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

/**
 * Reads the history out of everything Cue saved. A video belongs in it once something was done with it —
 * a question asked or a quiz written. Videos that were only open while the panel was are left out, or
 * browsing YouTube with the panel open would bury the ones that matter.
 */
export function buildLibrary(store: Record<string, unknown>): LibraryEntry[] {
  const recent = record(store['recent-videos']) || {};
  const entries = new Map<string, LibraryEntry>();
  const entry = (id: string) => {
    let found = entries.get(id);
    if (!found) entries.set(id, found = { id, title: '', channel: '', duration: 0, opened: Number(recent[id]) || 0, questions: [], answers: [], quiz: null });
    return found;
  };
  for (const [key, value] of Object.entries(store)) {
    const parsed = videoKey(key);
    if (parsed?.kind === 'chat' && Array.isArray(value)) {
      const messages = value.filter(record) as Partial<ChatMessage>[];
      const questions = messages.filter(message => message.role === 'user').map(message => text(message.text)).filter(Boolean);
      if (!questions.length) continue;
      const found = entry(parsed.id);
      found.questions = questions;
      found.answers = messages.filter(message => message.role === 'assistant').map(message => text(message.text)).filter(Boolean);
    }
    if (parsed?.kind === 'quiz') {
      const saved = record(value);
      const questions = record(saved?.quiz)?.questions;
      if (!Array.isArray(questions) || !questions.length) continue;
      const answers = Array.isArray(saved!.answers) ? saved!.answers : [];
      entry(parsed.id).quiz = {
        total: questions.length,
        answered: answers.filter(Boolean).length,
        correct: answers.filter(answer => record(answer)?.correct === true).length,
        done: saved!.done === true,
      };
    }
  }
  for (const found of entries.values()) {
    const meta = record(store[`meta:${found.id}`]);
    if (!meta) continue;
    found.title = text(meta.title);
    found.channel = text(meta.channel);
    found.duration = Number(meta.duration) > 0 ? Number(meta.duration) : 0;
  }
  return [...entries.values()];
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
export function sortLibrary(entries: LibraryEntry[], sort: LibrarySort): LibraryEntry[] {
  const recent = (a: LibraryEntry, b: LibraryEntry) => b.opened - a.opened;
  // Videos still waiting for a name go last, not first, in an alphabetical list.
  const byName = (pick: (entry: LibraryEntry) => string) => (a: LibraryEntry, b: LibraryEntry) =>
    Number(!pick(a)) - Number(!pick(b)) || collator.compare(pick(a), pick(b)) || recent(a, b);
  const order = {
    recent,
    oldest: (a: LibraryEntry, b: LibraryEntry) => a.opened - b.opened,
    title: byName(entry => entry.title),
    channel: byName(entry => entry.channel),
    questions: (a: LibraryEntry, b: LibraryEntry) => b.questions.length - a.questions.length || recent(a, b),
  }[sort] ?? recent;
  return [...entries].sort(order);
}

export const searchTerms = (query: string) => [...new Set(query.toLocaleLowerCase().split(/\s+/).filter(Boolean))];
export interface LibraryMatch { entry: LibraryEntry; snippet: { from: 'question' | 'answer'; text: string } | null }
/**
 * Every word of the query must appear somewhere in the video's title, channel, questions or answers.
 * When the title and channel do not explain the match, the question or answer that does is returned
 * as a snippet, so a search for a topic shows where it came up.
 */
export function searchLibrary(entries: LibraryEntry[], query: string): LibraryMatch[] {
  const terms = searchTerms(query);
  if (!terms.length) return entries.map(entry => ({ entry, snippet: null }));
  const matches: LibraryMatch[] = [];
  for (const entry of entries) {
    const heading = `${entry.title}\n${entry.channel}`.toLocaleLowerCase();
    const passages = [
      ...entry.questions.map(text => ({ from: 'question' as const, text, lower: text.toLocaleLowerCase() })),
      ...entry.answers.map(text => ({ from: 'answer' as const, text, lower: text.toLocaleLowerCase() })),
    ];
    if (!terms.every(term => heading.includes(term) || passages.some(passage => passage.lower.includes(term)))) continue;
    const unexplained = terms.filter(term => !heading.includes(term));
    if (!unexplained.length) { matches.push({ entry, snippet: null }); continue; }
    // The passage that mentions the most of what the title does not; questions win ties.
    let best: (typeof passages)[number] | null = null, bestScore = 0;
    for (const passage of passages) {
      const score = unexplained.filter(term => passage.lower.includes(term)).length;
      if (score > bestScore) { best = passage; bestScore = score; }
    }
    matches.push({ entry, snippet: best && { from: best.from, text: excerpt(best.text, unexplained) } });
  }
  return matches;
}

/** A window of `text` around the first term it contains, cut on word boundaries. */
export function excerpt(source: string, terms: string[], room = 140): string {
  const text = source.replace(/\s+/g, ' ').trim();
  if (text.length <= room) return text;
  const lower = text.toLocaleLowerCase();
  const at = Math.min(...terms.map(term => lower.indexOf(term)).filter(index => index >= 0));
  let start = Number.isFinite(at) ? Math.max(0, at - 40) : 0;
  if (start > 0) { const space = text.indexOf(' ', start); if (space >= 0 && space < at) start = space + 1; }
  let end = Math.min(text.length, start + room);
  if (end < text.length) { const space = text.lastIndexOf(' ', end); if (space > Math.max(start, Number.isFinite(at) ? at : start)) end = space; }
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

/** "Today", "Yesterday", "3 days ago", then a date; the year only when it is not this one. */
export function formatOpened(at: number, now = Date.now()): string {
  if (!at) return '';
  const day = (ms: number) => { const date = new Date(ms); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); };
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  const date = new Date(at);
  return date.toLocaleDateString('en', { month: 'short', day: 'numeric', ...(date.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) });
}

/**
 * The videos whose saved state is kept: the `keep` most recently opened, and the `keep` most recent that
 * hold a conversation or a quiz — so a long run of videos only glanced at cannot push those out.
 */
export function videosToKeep(recent: Record<string, number>, used: Set<string>, keep: number): Set<string> {
  const ids = Object.keys(recent).sort((a, b) => (recent[b] || 0) - (recent[a] || 0));
  return new Set([...ids.slice(0, keep), ...ids.filter(id => used.has(id)).slice(0, keep)]);
}
