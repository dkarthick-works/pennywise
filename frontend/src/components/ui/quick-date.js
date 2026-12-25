/* <quick-date bias="past|future" default="today" order="dmy|mdy" name="...">
   el.value  -> "2026-12-25" or ""      event: "change"
   QuickDate.parse(text, {today, bias, order}) -> {date, alt} or null */
const QuickDate = (() => {
  const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const DAY_RE = '(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)';
  const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

  // Noon avoids daylight-saving jumps.
  const make = (y, m, d) => {
    const x = new Date(y, m, d, 12);
    return x.getFullYear() === y && x.getMonth() === m && x.getDate() === d ? x : null;
  };
  const noon = d => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
  const addMonths = (d, n) => {
    const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0, 12);
    return new Date(last.getFullYear(), last.getMonth(), Math.min(d.getDate(), last.getDate()), 12);
  };
  const iso = d => `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fromIso = s => {
    const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || '');
    return m && make(+m[1], m[2] - 1, +m[3]);
  };
  const diff = (a, b) => Math.round((noon(a) - noon(b)) / 864e5);

  function parse(text, opt = {}) {
    const today = noon(opt.today || new Date());
    const dir = opt.bias === 'past' ? -1 : 1;
    const mdy = opt.order === 'mdy';
    const s = String(text).toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1').replace(/[,]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s) return null;
    const ok = (date, alt) => date ? { date, alt: alt && +alt !== +date ? alt : null } : null;
    const inBias = d => dir < 0 ? d <= today : d >= today;
    const year = y => {
      if (y.length !== 2) return +y;
      const full = 2000 + +y;
      return dir < 0 && full > today.getFullYear() ? full - 100 : full;
    };
    // No year given: the closest one on the chosen side. 8 steps reach a leap year.
    const dayMonth = (d, m, y) => {
      if (m < 0 || m > 11) return null;
      if (y) return make(year(y), m, d);
      for (let i = 0; i <= 8; i++) {
        const x = make(today.getFullYear() + i * dir, m, d);
        if (x && inBias(x)) return x;
      }
      return null;
    };
    const dayOnly = (d, weekday) => {
      for (let i = 0; i < 60; i++) {
        const b = new Date(today.getFullYear(), today.getMonth() + i * dir, 1);
        const x = make(b.getFullYear(), b.getMonth(), d);
        if (x && inBias(x) && (weekday == null || x.getDay() === weekday)) return x;
      }
      return null;
    };
    const numeric = (a, b, y) => {
      const dm = dayMonth(+a, b - 1, y), md = dayMonth(+b, a - 1, y);
      return mdy ? ok(md || dm, md && dm) : ok(dm || md, dm && md);
    };
    const dayIndex = w => DAYS.findIndex(d => d.startsWith(w.slice(0, 3)));
    const monthIndex = w => MONTHS.findIndex(m => m.startsWith(w.slice(0, 3)));
    let m;

    // Short forms: the whole text must match.
    if (/^(t|tod|today|now)$/.test(s)) return ok(today);
    if (/^(y|yes|yest|yesterday)$/.test(s)) return ok(addDays(today, -1));
    if (/^(tom|tmr|tmrw|tomorrow)$/.test(s)) return ok(addDays(today, 1));
    if ((m = /^([+-]?) ?(\d{1,4}) ?(d|days?|w|weeks?|m|months?|y|years?)?$/.exec(s)) && (m[1] || m[3])) {
      const n = m[2] * (m[1] === '-' ? -1 : m[1] === '+' ? 1 : dir), u = (m[3] || 'd')[0];
      return ok(u === 'd' ? addDays(today, n) : u === 'w' ? addDays(today, n * 7) : addMonths(today, u === 'm' ? n : n * 12));
    }
    if (/^\d+$/.test(s)) {
      if (s.length <= 2) return ok(dayOnly(+s));
      if (s.length === 3) return numeric(s[0], s.slice(1)) || numeric(s.slice(0, 2), s[2]);
      if (s.length === 4) return numeric(s.slice(0, 2), s.slice(2));
      if (s.length === 6) return numeric(s.slice(0, 2), s.slice(2, 4), s.slice(4));
      if (s.length === 8) {
        const r = numeric(s.slice(0, 2), s.slice(2, 4), s.slice(4));
        return r && r.date.getFullYear() >= 1800 ? r : ok(make(+s.slice(0, 4), s.slice(4, 6) - 1, +s.slice(6)));
      }
      return null;
    }

    // Longer forms: found anywhere, so pasted sentences work.
    if ((m = /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(s))) return ok(make(+m[1], m[2] - 1, +m[3]));
    if ((m = new RegExp(`\\b(\\d{1,2}) ?(?:of )?[-/. ]?${MONTH_RE}(?![a-z])[-/. ]*(\\d{4}|\\d{2}(?![\\d:]))?`).exec(s))) return ok(dayMonth(+m[1], monthIndex(m[2]), m[3]));
    if ((m = new RegExp(`\\b${MONTH_RE}\\.? ?(\\d{1,2})(?![\\d:])(?: (\\d{4}|\\d{2}(?![\\d:])))?`).exec(s))) return ok(dayMonth(+m[2], monthIndex(m[1]), m[3]));
    if ((m = /(?:^|[^\d])(\d{1,2})[-/. ](\d{1,2})(?:[-/. ](\d{4}|\d{2}))?(?![\d:])/.exec(s))) return numeric(m[1], m[2], m[3]);
    if ((m = /\b(\d{1,3}) (day|week|month|year)s? ago\b/.exec(s))) return parse(`-${m[1]}${m[2][0]}`, opt);
    if ((m = /\bin (\d{1,3}) (day|week|month|year)s?\b/.exec(s))) return parse(`+${m[1]}${m[2][0]}`, opt);
    if ((m = new RegExp(`\\b(?:(next|last) )?${DAY_RE}\\b(?: (\\d{1,2})(?![\\d:]| ?[ap]m))?`).exec(s))) {
      const w = dayIndex(m[2]);
      if (m[3]) return ok(dayOnly(+m[3], w));
      const side = m[1] === 'next' ? 1 : m[1] === 'last' ? -1 : dir;
      const gap = side > 0 ? (w - today.getDay() + 7) % 7 || 7 : -((today.getDay() - w + 7) % 7 || 7);
      return ok(addDays(today, gap));
    }
    if ((m = /\b(today|yesterday|tomorrow)\b/.exec(s))) return parse(m[1], opt);
    return null;
  }

  const show = d => `${DAYS[d.getDay()].replace(/^./, c => c.toUpperCase()).slice(0, 3)}, ${d.getDate()} ${short(d)} ${d.getFullYear()}`;
  const short = d => MONTHS[d.getMonth()].replace(/^./, c => c.toUpperCase()).slice(0, 3);
  function distance(d, today = new Date()) {
    const n = diff(d, today), a = Math.abs(n);
    if (!n) return 'Today';
    if (a === 1) return n > 0 ? 'Tomorrow' : 'Yesterday';
    const t = a < 60 ? `${a} days` : a < 730 ? `${Math.round(a / 30.44)} months` : `${Math.floor(a / 365.25)} years`;
    return n > 0 ? `In ${t}` : `${t} ago`;
  }
  return { parse, show, distance, iso, fromIso, addDays, addMonths, MONTHS };
})();

export default QuickDate;

if (typeof HTMLElement !== 'undefined') {
  const css = document.createElement('style');
  css.textContent = `
quick-date{display:block;--qa:var(--qd-accent,#ff4a1c);--ql:var(--qd-line,currentColor)}
quick-date .row{display:flex;border:2px solid var(--ql);border-radius:6px;overflow:hidden}
quick-date .row:focus-within{outline:3px solid var(--ql);outline-offset:3px}
quick-date input{flex:1;width:100%;min-width:0;height:56px;padding:0 14px;border:0;outline:0;background:transparent;color:inherit;font-family:inherit;font-size:18px;font-weight:600}
quick-date input::placeholder{color:inherit;opacity:.65}
quick-date button{font:inherit;color:inherit;background:transparent;border:0;min-height:44px;min-width:44px;cursor:pointer;touch-action:manipulation}
quick-date button:focus-visible{outline:3px solid currentColor;outline-offset:-3px}
quick-date .row button{border-left:2px solid var(--ql);font-size:20px}
quick-date .out{min-height:2.6em;margin:10px 0 8px;line-height:1.3}
quick-date .out b{display:block;font-size:1.5em;line-height:1.15}
quick-date .chips{display:flex;flex-wrap:wrap;gap:8px}
quick-date .chips button{border:1.5px solid var(--ql);border-radius:22px;padding:0 16px;font-size:15px}
quick-date .cal{margin-top:12px;max-width:340px}
quick-date .cal header{display:flex;align-items:center}
quick-date .cal header b{flex:1;text-align:center}
quick-date .grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));text-align:center;font-size:15px}
quick-date .grid button{min-width:0;border-radius:6px}
quick-date .grid [aria-pressed=true]{background:currentColor}
quick-date .grid [aria-pressed=true] span{filter:invert(1) grayscale(1)}
quick-date .grid .now{text-decoration:underline;text-underline-offset:4px;font-weight:700}
quick-date [hidden]{display:none}`;
  document.head.append(css);

  let uid = 0;
  customElements.get('quick-date') || customElements.define('quick-date', class extends HTMLElement {
    static formAssociated = true;
    #date = null; #month = null; #form = this.attachInternals?.();

    connectedCallback() {
      if (this.box) return;
      const id = `${this.id || 'qd' + ++uid}-input`;
      this.innerHTML = `
<div class="row"><input id="${id}" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="${id}-out">
<button type="button" data-step="-1" aria-label="One day earlier">−</button><button type="button" data-step="1" aria-label="One day later">+</button>
<button type="button" class="open" aria-label="Open calendar" aria-expanded="false"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M2 4h16v14H2zM2 8.500h16M6 1.500v4M14 1.500v4"/></svg></button></div>
<div class="out" id="${id}-out" aria-live="polite"></div><div class="chips"></div><div class="cal" hidden></div>`;
      this.box = this.querySelector('input');
      this.box.setAttribute('aria-label', this.getAttribute('label') || 'Date');
      this.box.placeholder = this.getAttribute('placeholder') || '25, fri, +3, 25 dec';
      this.out = this.querySelector('.out');
      this.cal = this.querySelector('.cal');
      this.openBtn = this.querySelector('.open');

      this.box.addEventListener('focus', () => this.box.select());
      this.box.addEventListener('input', () => this.#read());
      this.box.addEventListener('change', e => e.stopPropagation()); // only our own change event leaves
      this.box.addEventListener('blur', () => this.#tidy());
      this.box.addEventListener('keydown', e => {
        if (e.isComposing) return;
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          this.#step((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 7 : 1));
        } else if (e.key === 'Enter' && this.#date) {
          this.#tidy(); this.box.select();
        }
      });
      this.addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.step) this.#step(+b.dataset.step);
        else if (b.dataset.date) {
          const inCal = b.closest('.cal'); // check first: #set redraws the calendar and detaches b
          this.#set(QuickDate.fromIso(b.dataset.date));
          if (inCal) this.#toggle(false);
        }
        else if (b.dataset.move) { this.#month = QuickDate.addMonths(this.#month, +b.dataset.move); this.#drawCal(b.dataset.move); }
        else if (b === this.openBtn) this.#toggle(this.cal.hidden);
      });
      this.cal.addEventListener('keydown', e => { if (e.key === 'Escape') this.#toggle(false); });

      this.#chips();
      if (this.getAttribute('default') === 'today') this.#set(new Date(), false);
      else this.#render();
    }

    get bias() { return this.getAttribute('bias') === 'past' ? 'past' : 'future'; }
    get value() { return this.#date ? QuickDate.iso(this.#date) : ''; }
    set value(v) { this.#set(QuickDate.fromIso(v), false); }
    get text() { return this.box.value; }
    set text(t) { this.box.value = t; this.#read(); }

    #chips() {
      const { addDays, iso, parse } = QuickDate, t = new Date(), opt = { bias: this.bias };
      const list = this.getAttribute('chips') === 'none' ? []
        : this.bias === 'past' ? [['Today', t], ['Yesterday', addDays(t, -1)], ['2 days ago', addDays(t, -2)]]
        : [['Tomorrow', addDays(t, 1)], ['Next Monday', parse('mon', opt).date], ['In 1 week', addDays(t, 7)]];
      this.querySelector('.chips').innerHTML = list.map(([n, d]) => `<button type="button" data-date="${iso(d)}">${n}</button>`).join('');
    }
    #read() {
      const r = QuickDate.parse(this.box.value, { bias: this.bias, order: this.getAttribute('order') });
      this.#commit(r?.date || null, r?.alt);
    }
    #set(d, fire = true) { this.box.value = d ? QuickDate.show(d) : ''; this.#commit(d, null, fire); }
    #step(n) { this.#set(QuickDate.addDays(this.#date || new Date(), n)); }
    #tidy() { if (this.#date) this.box.value = QuickDate.show(this.#date); }
    #commit(d, alt, fire = true) {
      const old = this.value;
      this.#date = d;
      this.#form?.setFormValue(this.value || null);
      this.#render(alt);
      if (!this.cal.hidden) { this.#month = d || this.#month; this.#drawCal(); }
      if (fire && old !== this.value) this.dispatchEvent(new Event('change', { bubbles: true }));
    }
    #render(alt) {
      const { show, distance, iso } = QuickDate, d = this.#date;
      if (!d) {
        this.out.textContent = this.box.value.trim() ? 'Not a date yet. Try 25, fri or 25 dec.' : 'No date yet';
        return;
      }
      const wrong = this.bias === 'past' ? iso(d) > iso(new Date()) : iso(d) < iso(new Date());
      this.out.innerHTML = `<b>${show(d)}</b>${distance(d)}${wrong ? '. Check this: it is in the ' + (this.bias === 'past' ? 'future' : 'past') : ''}`
        + (alt ? ` <button type="button" data-date="${iso(alt)}" style="text-decoration:underline">Or ${show(alt)}?</button>` : '');
    }
    #toggle(open) {
      this.cal.hidden = !open;
      this.openBtn.setAttribute('aria-expanded', open);
      if (open) { this.#month = this.#date || new Date(); this.#drawCal(); } else this.openBtn.focus();
    }
    #drawCal(focusMove) {
      const { iso, MONTHS } = QuickDate, y = this.#month.getFullYear(), m = this.#month.getMonth();
      const lead = (new Date(y, m, 1).getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate(), now = iso(new Date());
      const nav = (k, l, c) => `<button type="button" data-move="${k}" aria-label="${l}">${c}</button>`;
      this.cal.innerHTML = `<header>${nav(-12, 'Previous year', '«')}${nav(-1, 'Previous month', '‹')}<b>${MONTHS[m].replace(/^./, c => c.toUpperCase())} ${y}</b>${nav(1, 'Next month', '›')}${nav(12, 'Next year', '»')}</header>
<div class="grid">${['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map(d => `<span>${d}</span>`).join('')}${'<i></i>'.repeat(lead)}${Array.from({ length: n }, (_, i) => {
        const v = iso(new Date(y, m, i + 1, 12));
        return `<button type="button" data-date="${v}" aria-pressed="${v === this.value}" class="${v === now ? 'now' : ''}"><span>${i + 1}</span></button>`;
      }).join('')}</div>`;
      if (focusMove) this.cal.querySelector(`[data-move="${focusMove}"]`).focus();
    }
  });
}
