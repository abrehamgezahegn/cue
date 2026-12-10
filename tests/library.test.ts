import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLibrary, excerpt, formatOpened, searchLibrary, sortLibrary, videoKey, videosToKeep, type LibraryEntry } from '../src/shared/library';

const day = 86_400_000;
const now = new Date(2026, 11, 7, 15, 0).getTime();
// What chrome.storage.local holds after a few sessions with Cue.
const store: Record<string, unknown> = {
  preferences: { theme: 'dark' },
  'recent-videos': { tok: now - 2 * day, rlhf: now - 30 * day, glance: now, quizonly: now - day },
  'meta:tok': { title: 'Let\'s build the GPT Tokenizer', channel: 'Andrej Karpathy', duration: 7_998.4 },
  'chat:tok': [
    { id: '1', role: 'user', text: 'Why does tokenization break arithmetic?' },
    { id: '2', role: 'assistant', text: 'Numbers are split into arbitrary chunks, so the model never sees digits line up.', answer: { parts: [] } },
    { id: '3', role: 'user', text: 'What is byte pair encoding?' },
  ],
  'meta:rlhf': { title: 'Deep Dive into LLMs', channel: 'Andrej Karpathy', duration: 12_600 },
  'chat:rlhf': [{ id: '1', role: 'user', text: 'Can the reward model be gamed?' }, { id: '2', role: 'assistant', text: 'Yes: RL discovers adversarial inputs that score well.' }],
  'quiz:rlhf': { videoId: 'rlhf', quiz: { questions: [{}, {}, {}, {}] }, answers: [{ correct: true }, { correct: false }, { correct: true }, null], done: false },
  // Opened with the panel, never asked about: not history.
  'meta:glance': { title: 'Cat compilation', channel: 'Cats', duration: 60 },
  'view:glance': { tab: 'ask', query: '' },
  // A conversation that was cleared leaves an empty list behind.
  'chat:cleared': [],
  'meta:quizonly': { title: 'Focus', channel: '', duration: 0 },
  'quiz:quizonly': { videoId: 'quizonly', quiz: { questions: [{}, {}] }, answers: [{ correct: true }, { correct: true }], done: true },
  // Asked about before titles were kept, and before opening times were.
  'chat:legacy': [{ id: '1', role: 'user', text: 'Summarise the talk' }],
};

test('the history lists videos with a conversation or a quiz, and nothing only glanced at', () => {
  const entries = buildLibrary(store);
  assert.deepEqual(entries.map(entry => entry.id).sort(), ['legacy', 'quizonly', 'rlhf', 'tok']);
  const tok = entries.find(entry => entry.id === 'tok')!;
  assert.equal(tok.title, 'Let\'s build the GPT Tokenizer');
  assert.equal(tok.channel, 'Andrej Karpathy');
  assert.deepEqual(tok.questions, ['Why does tokenization break arithmetic?', 'What is byte pair encoding?']);
  assert.equal(tok.opened, now - 2 * day);
  assert.equal(tok.quiz, null);
  assert.deepEqual(entries.find(entry => entry.id === 'rlhf')!.quiz, { total: 4, answered: 3, correct: 2, done: false });
  assert.deepEqual(entries.find(entry => entry.id === 'quizonly')!.quiz, { total: 2, answered: 2, correct: 2, done: true });
  const legacy = entries.find(entry => entry.id === 'legacy')!;
  assert.equal(legacy.title, '', 'a video saved before titles were kept waits to be named');
  assert.equal(legacy.opened, 0);
});

test('malformed storage is skipped, not thrown on', () => {
  const entries = buildLibrary({ 'chat:a': 'nonsense', 'chat:b': [null, 3, { role: 'user', text: 42 }], 'quiz:c': { quiz: null }, 'meta:d': 'x', 'recent-videos': [1, 2] });
  assert.deepEqual(entries, []);
  assert.equal(videoKey('quiz-drafts:abc')?.kind, 'quiz-drafts');
  assert.equal(videoKey('preferences'), null);
  assert.equal(videoKey('history-view'), null);
});

test('the history sorts by when, by name, and by how much was asked', () => {
  const entries = buildLibrary(store);
  const order = (sort: Parameters<typeof sortLibrary>[1]) => sortLibrary(entries, sort).map(entry => entry.id);
  assert.deepEqual(order('recent'), ['quizonly', 'tok', 'rlhf', 'legacy']);
  assert.deepEqual(order('oldest'), ['legacy', 'rlhf', 'tok', 'quizonly']);
  assert.deepEqual(order('title'), ['rlhf', 'quizonly', 'tok', 'legacy'], 'unnamed videos go last');
  assert.deepEqual(order('channel'), ['tok', 'rlhf', 'quizonly', 'legacy'], 'same channel: most recent first; no channel last');
  assert.deepEqual(order('questions'), ['tok', 'rlhf', 'legacy', 'quizonly']);
});

test('search needs every word, and shows the question or answer that matched', () => {
  const entries = buildLibrary(store);
  const ids = (query: string) => searchLibrary(entries, query).map(match => match.entry.id);
  assert.deepEqual(ids(''), entries.map(entry => entry.id));
  assert.deepEqual(ids('karpathy').sort(), ['rlhf', 'tok']);
  assert.deepEqual(ids('KARPATHY tokenizer'), ['tok']);
  assert.deepEqual(ids('karpathy focus'), [], 'every word must match the same video');
  const byTitle = searchLibrary(entries, 'tokenizer')[0];
  assert.equal(byTitle.snippet, null, 'a title match needs no snippet');
  const byQuestion = searchLibrary(entries, 'arithmetic')[0];
  assert.equal(byQuestion.entry.id, 'tok');
  assert.deepEqual(byQuestion.snippet, { from: 'question', text: 'Why does tokenization break arithmetic?' });
  const byAnswer = searchLibrary(entries, 'adversarial')[0];
  assert.equal(byAnswer.entry.id, 'rlhf');
  assert.equal(byAnswer.snippet?.from, 'answer');
  // The words the title explains do not pick the snippet; the rest do.
  const mixed = searchLibrary(entries, 'karpathy digits')[0];
  assert.equal(mixed.entry.id, 'tok');
  assert.equal(mixed.snippet?.from, 'answer');
});

test('a long answer is cut to a window around the match, on word boundaries', () => {
  const long = `${'Intro words about something else entirely. '.repeat(6)}Here the reward model gets gamed by reinforcement learning. ${'Then more talk follows here. '.repeat(6)}`;
  const cut = excerpt(long, ['gamed']);
  assert.ok(cut.startsWith('…') && cut.endsWith('…'), cut);
  assert.ok(cut.includes('gets gamed by reinforcement'), cut);
  assert.ok(cut.length <= 143, `${cut.length} characters`);
  assert.ok(!/\s…$/.test(cut) && !/^…\s/.test(cut), 'no dangling spaces');
  assert.equal(excerpt('Short and sweet', ['sweet']), 'Short and sweet');
});

test('opening times read as days, then dates', () => {
  assert.equal(formatOpened(now - 60_000, now), 'Today');
  assert.equal(formatOpened(new Date(2026, 11, 6, 23, 59).getTime(), now), 'Yesterday');
  assert.equal(formatOpened(now - 3 * day, now), '3 days ago');
  assert.equal(formatOpened(new Date(2026, 2, 4, 9).getTime(), now), 'Mar 4');
  assert.equal(formatOpened(new Date(2024, 2, 4, 9).getTime(), now), 'Mar 4, 2024');
  assert.equal(formatOpened(0, now), '');
});

test('videos only glanced at cannot push used ones out of storage', () => {
  const recent: Record<string, number> = {};
  for (let i = 0; i < 10; i++) recent[`glance${i}`] = 1000 + i;   // newest
  for (let i = 0; i < 4; i++) recent[`used${i}`] = 10 + i;         // older, but asked about
  const used = new Set(['used0', 'used1', 'used2', 'used3']);
  const kept = videosToKeep(recent, used, 3);
  assert.deepEqual([...kept].sort(), ['glance7', 'glance8', 'glance9', 'used1', 'used2', 'used3']);
  // With room for everything, everything stays.
  assert.equal(videosToKeep(recent, used, 50).size, 14);
});

test('an entry with nothing but a title is not history', () => {
  const entry: LibraryEntry[] = buildLibrary({ 'meta:x': { title: 'x', channel: 'y', duration: 1 } });
  assert.equal(entry.length, 0);
});
