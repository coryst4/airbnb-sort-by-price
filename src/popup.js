/* Поп-ап кнопки на панелі. Стан живе в контент-скрипті (sessionStorage вкладки),
   тому поп-ап його не зберігає, а запитує повідомленням і малює відповідні дії. */
'use strict';

const api = (typeof browser !== 'undefined' ? browser : chrome);

function t(key, subs) {
  try { return api.i18n.getMessage(key, subs) || key; } catch { return key; }
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

// Сторінка пошуку? Адресу видно завдяки activeTab — дозвіл дається тоді, коли
// користувач сам відкриває поп-ап.
function looksLikeSearch(url) {
  try {
    const u = new URL(url);
    return /(^|\.)airbnb\./i.test(u.hostname) && u.pathname.startsWith('/s/');
  } catch { return false; }
}

async function activeTab() {
  const tabs = await api.tabs.query({ active: true, currentWindow: true });
  return (tabs && tabs[0]) || null;
}

// Стан вкладки. Якщо контент-скрипта на сторінці пошуку немає (наприклад,
// регіональний домен Airbnb, якого немає в маніфесті), підключаємо його самі:
// activeTab це дозволяє, бо поп-ап відкрив користувач. Просити F5 не треба.
async function askState(tab) {
  const ask = () => api.tabs.sendMessage(tab.id, { type: 'abps-state' });
  try { return await ask(); } catch {}
  if (!tab.url || !looksLikeSearch(tab.url)) return null;
  try {
    await api.tabs.executeScript(tab.id, { file: '/content.js' });
    return await ask();
  } catch { return null; }
}

function act(tabId, type) {
  return async () => {
    try { await api.tabs.sendMessage(tabId, { type }); } catch {}
    window.close();
  };
}

function render(state, tab) {
  const body = document.getElementById('body');
  body.textContent = '';

  // Не пошук — або пошук, до якого так і не вдалося під'єднатись.
  if (!state || !state.onSearch) {
    const unreachable = !state && tab && tab.url && looksLikeSearch(tab.url);
    body.appendChild(el('p', 'note', unreachable ? t('popup_reload') : t('action_not_search')));
    return;
  }

  if (state.running) {
    body.appendChild(el('p', 'note num', t('bar_progress', [String(state.count)])));

    const bar = el('div', 'pbar');
    const fill = el('i');
    const done = state.totalPages > 0 ? state.pagesDone / state.totalPages : 0;
    fill.style.width = (Math.min(1, Math.max(0, done)) * 100).toFixed(1) + '%';
    bar.appendChild(fill);
    body.appendChild(bar);

    const stop = el('button', 'primary', t('btn_stop'));
    stop.addEventListener('click', act(tab.id, 'abps-stop'));
    body.appendChild(stop);
    stop.focus();
    return;
  }

  const go = el('button', 'primary', t('bar_sort'));
  go.addEventListener('click', act(tab.id, 'abps-start'));
  body.appendChild(go);

  if (state.count > 0) {
    const list = el('button', 'ghost', t('bar_list', [String(state.count)]));
    list.addEventListener('click', act(tab.id, 'abps-show'));
    body.appendChild(list);
  } else {
    body.appendChild(el('p', 'hint', t('popup_hint')));
  }
  go.focus();
}

(async () => {
  document.getElementById('head').textContent = t('ext_name');
  let tab = null, state = null;
  try {
    tab = await activeTab();
    if (tab) state = await askState(tab);
  } catch {
    state = null;
  }
  render(state, tab);
})();
