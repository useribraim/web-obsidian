import { ROUND_SIZE, INTERVIEW_TOPICS, INTERVIEW_QUESTIONS, interviewTopic, interviewQuestion, pickQuestions, gradeRound, mistakesMarkdown } from './interview-data.js';
import { questionStudy } from './interview-study.js';

const $ = selector => document.querySelector(selector);
const main = $('#app-main');
const standalone = main.dataset.standalone === 'prep';
const storageKey = 'interviewRound:v1';
const studyKey = 'interviewStudy:v1';

// Single source of truth for the interview UI, shared by index.html and prep.html.
$('#interview-view').innerHTML = `
  <div class="interview-content">
    <div class="interview-heading"><button id="interview-close" class="tool" type="button">‹ Notes</button><span>Practice → understand → revisit</span></div>
    <div class="interview-intro"><span class="interview-eyebrow">A SMALL DAILY PRACTICE</span><h1>Interview prep</h1><p>Ten questions. Keep what you missed.</p></div>
    <p id="interview-recovery" class="interview-warning" role="status" hidden></p>
    <details id="interview-study-list" class="interview-study-list"></details>
    <div id="interview-setup" class="interview-card">
      <h2>What are we working on?</h2>
      <p>Choose a topic for a fresh, shuffled round. You’ll get an explanation after each answer.</p>
      <label for="interview-topic">Practice topic</label><select id="interview-topic"></select>
      <label for="interview-difficulty">Difficulty</label>
      <select id="interview-difficulty"><option value="all">All levels</option><option value="fundamentals">Fundamentals</option><option value="intermediate">Intermediate</option></select>
      <div class="interview-details"><span>10 multiple-choice questions</span><span>About 5–10 minutes</span></div>
      <button id="interview-start" class="tool interview-primary" type="button">Start a round →</button>
      <div class="interview-save-hint"><strong>Your mistakes become your study notes.</strong><p>At the end, missed questions, your answers, and explanations are saved in a new notebook note. Download a Markdown file too, if you like.</p></div>
      <p class="interview-bank">${INTERVIEW_QUESTIONS.length} explained Python 3 and C++17 questions. Choose a language and level, then revisit what you missed.</p>
    </div>
    <div id="interview-round" hidden>
      <div class="interview-round-meta"><span id="interview-round-topic"></span><span id="interview-step"></span></div>
      <progress id="interview-progress" max="${ROUND_SIZE}" value="0" aria-label="Questions answered"></progress>
      <form id="interview-form" class="interview-card">
        <fieldset id="interview-choices"><legend id="interview-question" tabindex="-1"></legend><div id="interview-options"></div></fieldset>
        <div id="interview-feedback" class="interview-feedback" role="status" hidden></div>
        <button id="interview-check" class="tool interview-primary" type="submit" disabled>Check answer</button>
        <button id="interview-unknown" class="tool interview-unknown" type="button">I don’t know — study later</button>
        <button id="interview-next" class="tool interview-primary" type="button" hidden>Next question →</button>
      </form>
      <p class="interview-bank">Leave and come back any time. This round stays in this tab through a reload.</p>
    </div>
    <div id="interview-results" hidden>
      <div class="interview-card interview-summary"><span class="interview-eyebrow">ROUND COMPLETE</span><h2 id="interview-score" tabindex="-1"></h2><p id="interview-result-message"></p></div>
      <div class="interview-result-actions">
        <button id="interview-download" class="tool" type="button">Download mistakes .md</button>
        <button id="interview-note" class="tool" type="button" hidden>${standalone ? 'Open notebook ↗' : 'Open saved note ↗'}</button>
        <button id="interview-save-retry" class="tool" type="button" hidden>Retry save</button>
        <button id="interview-again" class="tool interview-primary" type="button">New round →</button>
        <button id="interview-retry-mistakes" class="tool" type="button" hidden>Practice missed questions →</button>
      </div>
      <p id="interview-save-status" role="status"></p>
      <h2 id="interview-review-heading">Your review list</h2>
      <section id="interview-drill" class="interview-card interview-drill" aria-label="Missed-question practice" hidden></section>
      <div id="interview-mistakes"></div>
    </div>
  </div>`;

let round = null;
let note = null;
let saving = false;
let saved = false;
let downloaded = false;
let drill = null;
let studyIds = [];
let studyStorageWarning = '';

const studyList = $('#interview-study-list');
const unknownButton = $('#interview-unknown');
const difficultySelect = $('#interview-difficulty');
const retryMistakes = $('#interview-retry-mistakes');
const drillPanel = $('#interview-drill');

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(className, text, onClick) {
  const node = element('button', className, text);
  node.type = 'button';
  if (onClick) node.addEventListener('click', onClick);
  return node;
}

try {
  const stored = JSON.parse(localStorage.getItem(studyKey) || '[]');
  if (!Array.isArray(stored)) throw new Error('Invalid study list');
  studyIds = [...new Set(stored.filter(id => interviewQuestion(id)))];
} catch { studyStorageWarning = 'Your study list could not be restored. New items will stay here for this visit.'; }

function lessonDetails(item) {
  const study = questionStudy(item.id);
  const details = element('details', 'interview-basics');
  const pre = element('pre');
  pre.append(element('code', '', study.code));
  details.append(
    element('summary', '', `Study the basics: ${study.title}`),
    element('p', '', study.basics), pre,
    element('p', '', `Connect it to this question: ${item.explanation}`),
  );
  return details;
}

function renderRadioChoices(container, item, { name, answered, selected, letters = false }) {
  container.replaceChildren(...item.options.map((text, index) => {
    const label = element('label', 'interview-option');
    const input = Object.assign(element('input'), { type: 'radio', name, value: String(index), required: true, disabled: answered, checked: answered && index === selected });
    const isCorrect = answered && index === item.answer;
    const isWrong = answered && !isCorrect && index === selected;
    if (isCorrect) label.classList.add('correct');
    else if (isWrong) label.classList.add('incorrect');
    if (letters) {
      const copy = element('span', 'interview-option-copy');
      copy.append(element('span', '', text));
      if (isCorrect) copy.append(element('small', '', 'Correct answer'));
      else if (isWrong) copy.append(element('small', '', 'Your answer'));
      label.append(input, element('span', 'interview-letter', String.fromCharCode(65 + index)), copy);
    } else label.append(input, element('span', '', text));
    return label;
  }));
}

function fillFeedback(box, { correct, title, item, showBasics }) {
  box.classList.toggle('correct', correct);
  box.replaceChildren(element('strong', '', title), element('p', '', item.explanation));
  if (showBasics) box.append(lessonDetails(item));
}

function renderStudyList() {
  studyList.replaceChildren(
    element('summary', '', `Study later (${studyIds.length})`),
    element('p', '', 'Questions you marked “I don’t know”. Saved in this browser, not synced across devices. Study first, then try again without changing your round score.'),
  );
  if (studyStorageWarning) studyList.append(element('p', 'interview-warning', studyStorageWarning));
  if (!studyIds.length) studyList.append(element('p', '', 'Nothing waiting. Use “I don’t know” during a round to add a question.'));
  for (const id of studyIds) {
    const item = interviewQuestion(id);
    const card = element('article', 'interview-card interview-study-item');
    const practice = element('div', 'interview-study-practice');
    const retry = button('tool', 'Try this question again', () => {
      const choices = element('div', 'interview-drill-options');
      item.options.forEach((text, index) => {
        const option = button('tool interview-option', text, () => {
          for (const btn of choices.children) btn.disabled = true;
          choices.children[item.answer].classList.add('correct');
          if (index !== item.answer) option.classList.add('incorrect');
          const feedback = element('p', '', `${index === item.answer ? 'That’s right.' : 'Not yet.'} ${item.explanation}`);
          feedback.setAttribute('role', 'status');
          practice.append(feedback);
        });
        choices.append(option);
      });
      practice.replaceChildren(element('p', '', 'Choose an answer. This is practice, not a scored round.'), choices);
    });
    const understood = button('tool', 'Mark understood', () => {
      studyIds = studyIds.filter(value => value !== id);
      persistStudy();
      renderStudyList();
      studyList.querySelector('summary').focus();
    });
    card.append(element('span', 'interview-eyebrow', interviewTopic(item.topic).title), element('h3', '', item.prompt), lessonDetails(item), retry, understood, practice);
    studyList.append(card);
  }
}

function persistStudy() {
  try { localStorage.setItem(studyKey, JSON.stringify(studyIds)); studyStorageWarning = ''; }
  catch { studyStorageWarning = 'Browser storage is unavailable. This study list will not survive closing or reloading the page; download your round notes to keep the basics.'; }
}
function flagForStudy(id) {
  if (!studyIds.includes(id)) studyIds.push(id);
  persistStudy();
  renderStudyList();
}
renderStudyList();

function renderDrill(focus = true) {
  drillPanel.hidden = !drill;
  drillPanel.replaceChildren();
  if (!drill) return;
  const heading = element('h2', '', drill.index < drill.ids.length ? `Retry ${drill.index + 1} of ${drill.ids.length}` : 'Retry complete');
  heading.tabIndex = -1;
  drillPanel.append(heading);
  if (drill.index === drill.ids.length) {
    drillPanel.append(
      element('p', '', `${drill.correct} / ${drill.ids.length} correct on this retry. Your original round and saved note are unchanged.`),
      button('tool', 'Close practice', () => { drill = null; renderDrill(false); retryMistakes.focus(); }),
    );
  } else {
    const item = interviewQuestion(drill.ids[drill.index]);
    const answered = drill.selected !== null;
    const form = element('form');
    const fieldset = element('fieldset');
    const choices = element('div', 'interview-drill-options');
    renderRadioChoices(choices, item, { name: 'retry-answer', answered, selected: drill.selected });
    fieldset.append(element('legend', '', item.prompt), choices);
    form.append(fieldset);
    if (answered) {
      const feedback = element('div', 'interview-feedback');
      fillFeedback(feedback, {
        correct: drill.selected === item.answer,
        title: drill.selected === item.answer ? 'That’s right.' : 'Keep this one on your review list.',
        item, showBasics: drill.selected === -1,
      });
      form.append(feedback);
    }
    const action = Object.assign(element('button', 'tool interview-primary', answered ? 'Continue →' : 'Check retry'), { type: 'submit', disabled: !answered });
    choices.addEventListener('change', () => { action.disabled = false; });
    form.append(action);
    if (!answered) form.append(button('tool interview-unknown', 'I don’t know — study later', () => { flagForStudy(item.id); drill.selected = -1; renderDrill(); }));
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!answered) {
        const selected = form.querySelector('input:checked');
        if (!selected) return;
        drill.selected = Number(selected.value);
        if (drill.selected === item.answer) drill.correct += 1;
      } else { drill.index += 1; drill.selected = null; }
      renderDrill();
    });
    drillPanel.append(form);
  }
  if (focus) heading.focus();
}

const recovery = text => { $('#interview-recovery').textContent = text; $('#interview-recovery').hidden = !text; };
function persist() {
  try { sessionStorage.setItem(storageKey, JSON.stringify({ ...round, note, saved })); }
  catch { recovery('This browser cannot keep this round through a reload. Finish it before closing this page, and download your mistakes if saving fails.'); }
}
function restore() {
  try {
    const value = sessionStorage.getItem(storageKey);
    if (!value) return;
    const data = JSON.parse(value);
    if (!data || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(data.id)
      || !Array.isArray(data.answers) || !Number.isInteger(data.index) || data.index < 0 || data.index >= ROUND_SIZE
      || ![data.index, data.index + 1].includes(data.answers.length)) throw new Error('Invalid round');
    gradeRound(data.questionIds, [...data.answers, ...Array(ROUND_SIZE - data.answers.length).fill(0)], data.topic);
    if (data.completedAt && (data.answers.length !== ROUND_SIZE || data.index !== ROUND_SIZE - 1
      || new Date(data.completedAt).toISOString() !== data.completedAt)) throw new Error('Invalid round');
    round = { id: data.id, topic: data.topic, questionIds: data.questionIds, answers: data.answers, index: data.index, completedAt: data.completedAt || null };
    note = data.note?.id === data.id && typeof data.note.title === 'string' ? data.note : null;
    saved = Boolean(note && data.saved);
  } catch { recovery('The previous round could not be restored. Start a new one; any notes already saved are still in your notebook.'); }
}
const saveStatus = (text, error = false) => { $('#interview-save-status').textContent = text; $('#interview-save-status').classList.toggle('error', error); };
function updateActions(mistakesCount = round ? gradeRound(round.questionIds, round.answers, round.topic).mistakes.length : 0) {
  $('#interview-save-retry').hidden = saving || saved || !round || !mistakesCount;
  $('#interview-note').hidden = !note;
  $('#interview-again').disabled = saving || (!saved && !downloaded && mistakesCount > 0);
}
async function saveResults(result = gradeRound(round.questionIds, round.answers, round.topic)) {
  if (saving || saved || !round?.completedAt) return;
  if (!result.mistakes.length) { saved = true; saveStatus('No wrong answers, so no mistakes note was created.'); updateActions(0); return; }
  saving = true;
  saveStatus('Saving your mistakes to a new notebook note…');
  updateActions(result.mistakes.length);
  try {
    const response = await fetch('/api/interview/results', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ id: round.id, topic: round.topic, questionIds: round.questionIds, answers: round.answers, completedAt: round.completedAt }),
    });
    let data;
    try { data = await response.json(); } catch { throw new Error('Could not read the save response. Please retry.'); }
    if (!response.ok) throw new Error(data.error || 'Could not save your mistakes. Please retry.');
    if (data.note?.id !== round.id || typeof data.note.title !== 'string' || data.score !== result.score) throw new Error('Could not confirm the save. Please retry.');
    note = data.note;
    saved = true;
    persist();
    document.dispatchEvent(new CustomEvent('interview-note-saved', { detail: note }));
    saveStatus('Saved in your notebook. Open it on any signed-in device.');
  } catch (error) {
    saveStatus(error.message + ' Your answers are still here; retry or download a copy before starting a new round.', true);
  } finally { saving = false; updateActions(result.mistakes.length); }
}

function renderQuestion(focus = false) {
  const item = interviewQuestion(round.questionIds[round.index]);
  const answered = round.answers.length > round.index;
  const selected = round.answers[round.index];
  $('#interview-round-topic').textContent = `${interviewTopic(item.topic).title} · ${item.difficulty === 'intermediate' ? 'Intermediate' : 'Fundamentals'}`;
  $('#interview-step').textContent = `Question ${round.index + 1} of ${ROUND_SIZE}`;
  $('#interview-progress').value = round.answers.length;
  $('#interview-question').textContent = item.prompt;
  renderRadioChoices($('#interview-options'), item, { name: 'interview-answer', answered, selected, letters: true });
  $('#interview-check').hidden = unknownButton.hidden = answered;
  $('#interview-check').disabled = true;
  $('#interview-next').hidden = !answered;
  $('#interview-next').textContent = round.index === ROUND_SIZE - 1 ? 'See results →' : 'Next question →';
  const feedback = $('#interview-feedback');
  feedback.hidden = !answered;
  if (answered) {
    fillFeedback(feedback, {
      correct: selected === item.answer,
      title: selected === null ? 'Saved to Study later. No need to guess.' : selected === item.answer ? 'That’s right.' : 'One to revisit.',
      item, showBasics: selected === null,
    });
  } else feedback.replaceChildren();
  if (focus) $('#interview-question').focus({ preventScroll: true });
}

function renderResults(focus = false) {
  const result = gradeRound(round.questionIds, round.answers, round.topic);
  const count = result.mistakes.length;
  $('#interview-score').textContent = `${result.score} / ${result.total} correct`;
  $('#interview-result-message').textContent = count
    ? `${count} ${count === 1 ? 'concept' : 'concepts'} to revisit. A useful starting point for your next study session.`
    : 'A clean round. Try another topic and keep the momentum going.';
  $('#interview-download').hidden = retryMistakes.hidden = $('#interview-review-heading').hidden = !count;
  $('#interview-mistakes').replaceChildren(...result.mistakes.map(({ question: item, selected }, index) => {
    const card = element('article', 'interview-card interview-mistake');
    card.append(
      element('span', 'interview-eyebrow', interviewTopic(item.topic).title),
      element('h3', '', `${index + 1}. ${item.prompt}`),
      element('p', 'interview-wrong-answer', `Your answer: ${selected === null ? 'I don’t know — study later' : item.options[selected]}`),
      element('p', 'interview-right-answer', `Correct answer: ${item.options[item.answer]}`),
      element('p', 'interview-explanation', item.explanation),
      lessonDetails(item),
    );
    return card;
  }));
  if (saved) saveStatus(note ? 'Saved in your notebook. Open it on any signed-in device.' : 'No wrong answers, so no mistakes note was created.');
  updateActions(count);
  if (focus) $('#interview-score').focus({ preventScroll: true });
  saveResults(result);
}

function render(focus = false) {
  $('#interview-setup').hidden = Boolean(round);
  $('#interview-round').hidden = !round || Boolean(round.completedAt);
  $('#interview-results').hidden = !round?.completedAt;
  if (round?.completedAt) renderResults(focus);
  else if (round) renderQuestion(focus);
}

function clearRound(nextRound = null) {
  round = nextRound;
  drill = note = null;
  saved = downloaded = false;
  renderDrill(false);
}

for (const topic of INTERVIEW_TOPICS) $('#interview-topic').append(new Option(topic.title, topic.id));
$('#interview-start').addEventListener('click', () => {
  const topic = $('#interview-topic').value;
  clearRound({ id: crypto.randomUUID(), topic, questionIds: pickQuestions(topic, Math.random, difficultySelect.value), answers: [], index: 0, completedAt: null });
  recovery('');
  persist();
  render(true);
});
$('#interview-options').addEventListener('change', () => { $('#interview-check').disabled = false; });
$('#interview-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!round || round.answers.length > round.index) return;
  const selected = $('#interview-options input:checked');
  if (!selected) return;
  round.answers.push(Number(selected.value));
  persist();
  renderQuestion();
  $('#interview-next').focus({ preventScroll: true });
});
unknownButton.addEventListener('click', () => {
  if (!round || round.answers.length > round.index) return;
  round.answers.push(null);
  flagForStudy(round.questionIds[round.index]);
  persist();
  renderQuestion();
  $('#interview-next').focus({ preventScroll: true });
});
$('#interview-next').addEventListener('click', () => {
  if (!round || round.answers.length !== round.index + 1) return;
  if (round.index === ROUND_SIZE - 1) round.completedAt = new Date().toISOString();
  else round.index += 1;
  persist();
  render(true);
  $('#interview-view').scrollTo({ top: 0 });
});
retryMistakes.addEventListener('click', () => {
  if (!round?.completedAt) return;
  const ids = gradeRound(round.questionIds, round.answers, round.topic).mistakes.map(item => item.question.id);
  if (!ids.length) return;
  drill = { ids, index: 0, selected: null, correct: 0 };
  renderDrill();
});
$('#interview-save-retry').addEventListener('click', () => saveResults());
$('#interview-note').addEventListener('click', () => {
  if (!note) return;
  if (standalone) window.open('https://obsidian.ibraim.ie', '_blank', 'noopener');
  else window.openNote(note.id, { active: true });
});
$('#interview-download').addEventListener('click', () => {
  if (!round?.completedAt) return;
  const url = URL.createObjectURL(new Blob([mistakesMarkdown(round)], { type: 'text/markdown;charset=utf-8' }));
  const link = Object.assign(element('a'), { href: url, download: `interview-mistakes-${round.completedAt.slice(0, 10)}-${round.id.slice(0, 8)}.md` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  downloaded = true;
  updateActions();
});
$('#interview-again').addEventListener('click', () => {
  if ($('#interview-again').disabled) return;
  $('#interview-topic').value = round.topic;
  clearRound();
  try { sessionStorage.removeItem(storageKey); } catch {}
  render();
  $('#interview-topic').focus();
  $('#interview-view').scrollTo({ top: 0 });
});
$('#interview-close').addEventListener('click', () => {
  if (standalone) location.href = 'https://obsidian.ibraim.ie';
  else window.showReport(false);
});

let restored = false;
if (standalone) { restore(); render(); }
else {
  window.App.registerPage({
    route() {
      const active = location.hash === '#/interview';
      $('#interview-open').removeAttribute('aria-current');
      if (!active) { if (main.dataset.page === 'interview') window.showReport(false); return; }
      if (main.dataset.page !== 'interview') { window.showReport(false); main.dataset.page = 'interview'; }
      $('#interview-open').setAttribute('aria-current', 'page');
      if (!restored) { restore(); restored = true; }
      render();
    },
    close() {
      if (main.dataset.page !== 'interview') return;
      $('#interview-open').removeAttribute('aria-current');
      if (location.hash === '#/interview') history.pushState(null, '', location.pathname + location.search);
    },
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && main.dataset.page === 'interview' && !event.isComposing && !event.defaultPrevented) {
      event.preventDefault();
      window.showReport(false);
      $('#interview-open').focus();
    }
  });
}
