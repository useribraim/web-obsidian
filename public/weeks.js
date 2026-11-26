// Dates in day headings, and the weeks and months they fall in. Pure functions,
// so a Node script can test them without a browser. Each heading is read against
// the one before it so ambiguous dates like "01/10" after "9/30" resolve cleanly.
(function (root) {
  const DAY = 86400000;
  const DAY_FIRST_PENALTY = 20;
  const BACKWARD_PENALTY = 30;
  const FUTURE_PENALTY = 30;
  const DAYS_SHOWN = 1;

  const MONTHS = {};
  [
    ['jan', 'january', 'январь', 'января', 'yanvar', 'yanvarya', 'janvar', 'janvarya'],
    ['feb', 'february', 'февраль', 'февраля', 'fevral', 'fevralya', 'fevrala'],
    ['mar', 'march', 'март', 'марта', 'mart', 'marta'],
    ['apr', 'april', 'апрель', 'апреля', 'aprel', 'aprelya', 'aprela'],
    ['may', 'май', 'мая', 'maya', 'maja'],
    ['jun', 'june', 'июнь', 'июня', 'iyun', 'iyunya', 'iyuna', 'iyunia'],
    ['jul', 'july', 'июль', 'июля', 'iyul', 'iyulya', 'iyula', 'iyulia'],
    ['aug', 'august', 'август', 'августа', 'avgust', 'avgusta'],
    ['sep', 'sept', 'september', 'сентябрь', 'сентября', 'sentyabr', 'sentyabrya', 'sentabr', 'sentabrya'],
    ['oct', 'october', 'октябрь', 'октября', 'oktyabr', 'oktyabrya', 'oktabr', 'oktabrya'],
    ['nov', 'november', 'ноябрь', 'ноября', 'noyabr', 'noyabrya', 'noabr', 'noabrya'],
    ['dec', 'december', 'декабрь', 'декабря', 'dekabr', 'dekabrya', 'dekabra'],
  ].forEach((names, month) => names.forEach(name => { MONTHS[name] = month; }));

  const WEEKDAY = '(?:(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*\\.?,?\\s+)?';
  const DAY_MONTH = new RegExp('^' + WEEKDAY + '(\\d{1,2})(?:\\s*(?:st|nd|rd|th))?\\s+(?:of\\s+)?([a-zа-яё]{3,10})\\.?(?:,?\\s+(\\d{4}))?(?![\\wа-яё])', 'i');
  const MONTH_DAY = new RegExp('^' + WEEKDAY + '([a-zа-яё]{3,10})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?![\\wа-яё])', 'i');
  const ISO_DAY = /^(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/;
  const SLASH_DAY = /^(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?(?!\d)/;

  function validDate(year, month, day) {
    const date = new Date(year, month, day);
    return date.getFullYear() === year && date.getMonth() === month && date.getDate() === day ? date : null;
  }

  function mondayOf(date) {
    const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    return monday;
  }

  function bestReading(readings, year, anchor, fromHeading) {
    let best = null;
    for (const reading of readings) {
      const years = year ? [year] : [anchor.getFullYear() - 1, anchor.getFullYear(), anchor.getFullYear() + 1];
      for (const candidate of years) {
        const date = validDate(candidate, reading.month, reading.day);
        if (!date) continue;
        const order = fromHeading ? (date < anchor ? BACKWARD_PENALTY : 0) : (date > anchor ? FUTURE_PENALTY : 0);
        const score = Math.abs(date - anchor) / DAY + reading.penalty + order;
        if (!best || score < best.score) best = { date, score };
      }
    }
    return best ? best.date : null;
  }

  function editDistance(a, b) {
    let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i += 1) {
      const current = [i];
      for (let j = 1; j <= b.length; j += 1) {
        current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      previous = current;
    }
    return previous[b.length];
  }

  // Exact match, or a small typo in a long month name (first 3 letters must match).
  function monthNamed(word) {
    if (MONTHS[word] !== undefined) return MONTHS[word];
    for (const [name, month] of Object.entries(MONTHS)) {
      if (name.length >= 5 && name.slice(0, 3) === word.slice(0, 3) && editDistance(word, name) <= (name.length >= 7 ? 2 : 1)) {
        return month;
      }
    }
    return undefined;
  }

  function parseNamedDay(trimmed, anchor, fromHeading) {
    let day, name, year;
    let match = DAY_MONTH.exec(trimmed);
    if (match) [, day, name, year] = match;
    else if ((match = MONTH_DAY.exec(trimmed))) [, name, day, year] = match;
    else return null;
    const month = monthNamed(name.toLowerCase());
    return month === undefined ? null : bestReading([{ month, day: Number(day), penalty: 0 }], year ? Number(year) : null, anchor, fromHeading);
  }

  function parseDay(text, anchor, fromHeading = false) {
    const trimmed = text.trim();
    const iso = ISO_DAY.exec(trimmed);
    if (iso) return validDate(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    const match = SLASH_DAY.exec(trimmed);
    if (!match) return parseNamedDay(trimmed, anchor, fromHeading);
    const first = Number(match[1]);
    const second = Number(match[2]);
    const year = match[3] ? (match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3])) : null;
    const readings = [];
    if (first >= 1 && first <= 12) readings.push({ month: first - 1, day: second, penalty: 0 });
    if (second >= 1 && second <= 12 && second !== first) readings.push({ month: second - 1, day: first, penalty: DAY_FIRST_PENALTY });
    return bestReading(readings, year, anchor, fromHeading);
  }

  const isAmbiguousSlash = text => {
    const m = SLASH_DAY.exec(text.trim());
    return Boolean(m && Number(m[1]) <= 12 && Number(m[2]) <= 12);
  };

  function assignDates(texts, today = new Date()) {
    let anchor = today;
    let fromHeading = false;
    return texts.map((text, index) => {
      // Use the next unambiguous date as anchor for a leading ambiguous heading (e.g. 9/11 then 9/15).
      let firstAnchor = anchor;
      if (!fromHeading && isAmbiguousSlash(text)) {
        for (const next of texts.slice(index + 1)) {
          if (isAmbiguousSlash(next)) continue;
          const date = parseDay(next, anchor);
          if (date) { firstAnchor = date; break; }
        }
      }
      const date = parseDay(text, firstAnchor, fromHeading);
      if (date) { anchor = date; fromHeading = true; }
      return date;
    });
  }

  const lastDay = dates => [...dates].reverse().find(Boolean) || null;
  const shownFromDay = (last, count = DAYS_SHOWN) => new Date(last.getFullYear(), last.getMonth(), last.getDate() - (count - 1)).getTime();
  const monthKey = week => { const d = new Date(week); return d.getFullYear() + '-' + d.getMonth(); };

  root.NoteWeeks = { mondayOf, parseDay, assignDates, lastDay, shownFromDay, monthKey };
})(typeof window !== 'undefined' ? window : module.exports);
