import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Search, Trash2, X } from 'lucide-react';
import { readSaved, save } from './api';
import { formatTime } from '../shared/transcript';
import { formatOpened, isLibrarySort, librarySorts, searchLibrary, searchTerms, sortLibrary, type LibraryEntry, type LibrarySort } from '../shared/library';

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
function Highlight({ text, terms }: { text: string; terms: string[] }) {
  if (!terms.length) return <>{text}</>;
  const pattern = new RegExp(`(${[...terms].sort((a, b) => b.length - a.length).map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'giu');
  return <>{text.split(pattern).map((part, i) => i % 2 ? <mark key={i}>{part}</mark> : <React.Fragment key={i}>{part}</React.Fragment>)}</>;
}
function Activity({ entry, current }: { entry: LibraryEntry; current: boolean }) {
  const parts: React.ReactNode[] = [];
  if (entry.questions.length) parts.push(plural(entry.questions.length, 'question'));
  if (entry.quiz) parts.push(entry.quiz.done ? `Quiz ${entry.quiz.correct}/${entry.quiz.total} correct` : `Quiz ${entry.quiz.answered}/${entry.quiz.total} answered`);
  if (current) parts.push('Open now');
  else if (entry.opened) parts.push(formatOpened(entry.opened));
  // Each part wraps whole; a line breaks only between them.
  return <span className="history-sub history-activity">{parts.map((part, i) => <React.Fragment key={i}>{i > 0 && ' · '}<span className={current && i === parts.length - 1 ? 'history-now' : undefined}>{part}</span></React.Fragment>)}</span>;
}

/** Every video Cue was asked about or quizzed on, newest first unless sorted otherwise. */
export function HistoryView({ entries, currentId, sampleId, onOpen, onDelete, onClose }: {
  entries: LibraryEntry[] | null;
  currentId: string | null;
  /** The preview's sample video, which has no YouTube thumbnail. */
  sampleId?: string;
  onOpen: (entry: LibraryEntry, newTab: boolean) => void;
  onDelete: (id: string) => void;
  /** Present when a video is open to go back to. */
  onClose?: () => void;
}) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<LibrarySort>('recent');
  const [confirming, setConfirming] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  // The search and the order are saved like everything else typed into Cue, but only once read back.
  const restored = useRef(false);
  useEffect(() => {
    readSaved<{ query?: unknown; sort?: unknown } | null>('history-view', null).then(saved => {
      if (typeof saved?.query === 'string') setQuery(saved.query);
      if (isLibrarySort(saved?.sort)) setSort(saved.sort);
      restored.current = true;
    });
  }, []);
  useEffect(() => { if (restored.current) void save('history-view', { query, sort }); }, [query, sort]);
  useEffect(() => { if (onClose) search.current?.focus(); }, [Boolean(onClose)]);
  useEffect(() => {
    if (!onClose) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      if (confirming) { setConfirming(null); return; }
      onClose();
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose, confirming]);

  const terms = searchTerms(query);
  const matches = entries ? searchLibrary(sortLibrary(entries, sort), query) : [];
  const total = entries?.length ?? 0;
  return <section className="history" aria-label="History">
    <div className="history-tools">
      <div className="history-heading">
        {onClose && <button className="icon-button" aria-label="Back to the video" title="Back to the video" onClick={onClose}><ArrowLeft size={18}/></button>}
        <h2>History</h2>
      </div>
      <label className="search"><Search size={15}/><input ref={search} aria-label="Search history" value={query} onChange={event => setQuery(event.target.value)} placeholder="Titles, channels, questions, answers…"/>{query && <button aria-label="Clear history search" onClick={() => { setQuery(''); search.current?.focus(); }}><X size={14}/></button>}</label>
      <div className="history-count">
        <span>{entries === null ? '' : terms.length ? `${matches.length} of ${plural(total, 'video')}` : plural(total, 'video')}</span>
        <label className="history-sort"><span className="sr-only">Sort history</span><select aria-label="Sort history" value={sort} onChange={event => setSort(event.target.value as LibrarySort)}>{librarySorts.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      </div>
    </div>
    {entries !== null && total === 0 && <p className="history-empty">Videos you ask about or take a quiz on are listed here.</p>}
    {entries !== null && total > 0 && matches.length === 0 && <p className="history-empty">No videos match "{query.trim()}".</p>}
    {matches.length > 0 && <ol className="history-list">{matches.map(({ entry, snippet }) => {
      const current = entry.id === currentId;
      const title = entry.title || 'YouTube video';
      return <li key={entry.id} className={`history-row ${current ? 'current' : ''} ${confirming === entry.id ? 'confirming' : ''}`}>
        <a className="history-link" href={`https://www.youtube.com/watch?v=${entry.id}`} target="_blank" rel="noreferrer"
          aria-current={current ? 'page' : undefined}
          onClick={event => { event.preventDefault(); onOpen(entry, event.metaKey || event.ctrlKey || event.shiftKey); }}
          onAuxClick={event => { if (event.button !== 1) return; event.preventDefault(); onOpen(entry, true); }}>
          <span className="history-thumb">
            {entry.id === sampleId ? <span className="sample-cover"><span>Make<br/>room.</span></span> : <img src={`https://i.ytimg.com/vi/${entry.id}/mqdefault.jpg`} alt="" loading="lazy"/>}
            {entry.duration > 0 && <span className="history-duration">{formatTime(entry.duration)}</span>}
          </span>
          <span className="history-text">
            <span className="history-title" title={title}><Highlight text={title} terms={terms}/></span>
            {entry.channel && <span className="history-sub"><Highlight text={entry.channel} terms={terms}/></span>}
            <Activity entry={entry} current={current}/>
            {snippet && <span className="history-snippet"><span className="history-snippet-label">{snippet.from === 'question' ? 'Asked' : 'Answer'}</span><Highlight text={snippet.text} terms={terms}/></span>}
          </span>
        </a>
        <button className="icon-button history-delete" aria-label={`Delete ${title} from history`} title="Delete from history" aria-expanded={confirming === entry.id} onClick={() => setConfirming(confirming === entry.id ? null : entry.id)}><Trash2 size={15}/></button>
        {confirming === entry.id && <div className="history-confirm" role="group" aria-label="Confirm delete">
          <p>Delete this video's {[entry.questions.length && 'conversation', entry.quiz && 'quiz'].filter(Boolean).join(' and ')}? This can't be undone.</p>
          <button onClick={() => setConfirming(null)}>Keep it</button>
          <button className="text-strong" onClick={() => { setConfirming(null); onDelete(entry.id); }}>Delete</button>
        </div>}
      </li>;
    })}</ol>}
  </section>;
}
