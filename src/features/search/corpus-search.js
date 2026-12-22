import { search } from './static-search.js';
import { initSpeakerPickers } from './speaker-picker.js';
import { createSpeakerDirectory } from './speaker-directory.js';
import { initSpeakerChooser } from './speaker-chooser.js';
import { renderSearchResults } from './search-results.js';
import { make } from '../../lib/ui-controls.js';

const $ = (id) => document.getElementById(id);
const distanceHints = {
  chapter: '两人都在同一篇发言。每篇展示相距最近的两句，可展开查看两人的全部台词。',
  near: '两次发言之间最多有 5 条非空记录，包含其他人的台词、旁白和选项。',
  adjacent: '两人紧接着发言，中间没有其他台词、旁白或选项。',
};

function updateAddress(params) {
  const url = new URLSearchParams();
  if (params.mode === 'pair') {
    url.set('mode', 'pair');
    if (params.people) {
      url.set('first', params.people[0]);
      url.set('second', params.people[1]);
    }
    if (params.distance !== 'chapter') url.set('distance', params.distance);
  } else {
    if (params.q) url.set('q', params.q);
    if (params.field !== 'all') url.set('field', params.field);
  }
  if (params.chapter) url.set('chapter', params.chapter);
  if (params.page > 1) url.set('page', params.page);
  history.replaceState(null, '', location.pathname + (url.size ? '?' + url : '') + '#search');
}

export function initCorpusSearch(navigate, catalog) {
  const view = $('searchView');
  const query = $('globalQuery');
  const field = $('searchField');
  const first = $('pairFirst');
  const second = $('pairSecond');
  const distance = $('pairDistance');
  const chapter = $('searchChapter');
  const status = $('searchStatus');
  const results = $('results');
  const examples = $('searchExamples');
  const reset = $('searchReset');
  let pickers;
  let pair = false;
  let version = 0;
  let active;

  function showExamples() {
    examples.hidden = false;
    for (const img of examples.querySelectorAll('img[data-cover]:not([src])')) {
      img.onload = () => {
        img.hidden = false;
      };
      img.src = img.dataset.cover;
    }
  }

  function hint() {
    $('searchHint').textContent = pair
      ? distanceHints[distance.value]
      : '检索 ' + catalog.chapters.length.toLocaleString() + ' 篇剧情，支持正文、选项与发言标签。';
  }

  function mode(isPair) {
    pair = isPair;
    if (pair && !pickers) {
      const directory = createSpeakerDirectory(catalog);
      pickers = initSpeakerPickers(directory, first, second);
      let chooser;
      $('pairBrowse').onclick = () => {
        pickers.close();
        chooser ??= initSpeakerChooser(catalog, directory, (people) => {
          [first.value, second.value] = people;
          submit();
        });
        chooser.open(first.value, second.value);
      };
    }
    pickers?.close();
    $('searchPairMode').setAttribute('aria-pressed', String(pair));
    $('searchKeywordMode').setAttribute('aria-pressed', String(!pair));
    $('keywordFields').hidden = pair;
    $('pairFields').hidden = !pair;
    hint();
  }

  function clear(message = '') {
    version++;
    active = null;
    results.replaceChildren();
    status.dataset.state = message ? 'error' : 'idle';
    status.textContent = message;
    $('searchFilterRow').hidden = true;
    reset.hidden = !(pair ? first.value || second.value : query.value);
    view.scrollTop = 0;
    showExamples();
    updateAddress({
      mode: pair ? 'pair' : 'keyword',
      distance: distance.value,
      field: field.value,
    });
  }

  function submit(page = 1, selected = '') {
    pickers?.close();
    if (pair) {
      const people = [pickers.resolve(first.value), pickers.resolve(second.value)];
      if (!first.value.trim() || !second.value.trim()) return clear('请填写两位发言人的名字。');
      if (!people[0] || !people[1])
        return clear('没有找到这个发言标签，请从候选列表中选择完整名字。');
      if (people[0] === people[1]) return clear('请选择两位不同的发言人。');
      [first.value, second.value] = people;
      active = { mode: 'pair', people, distance: distance.value };
    } else {
      const q = query.value.trim();
      if (!q || q.length > 100) return clear('请输入 1 至 100 个字符。');
      active = { mode: 'keyword', q, field: field.value };
    }
    run(page, selected);
  }

  async function run(page, selected) {
    const ticket = ++version;
    const params = { ...active, page, chapter: selected };
    updateAddress(params);
    const address = location.href;
    view.scrollTop = 0;
    examples.hidden = true;
    reset.hidden = false;
    results.replaceChildren();
    status.dataset.state = 'loading';
    status.textContent = '正在检索…';
    $('searchFilterRow').hidden = true;
    try {
      const data = await search(params, catalog, (loaded, total) => {
        if (ticket !== version) return;
        status.textContent =
          loaded === total ? '正在检索…' : '正在加载剧情索引 ' + loaded + ' / ' + total;
      });
      if (ticket !== version) return;
      // Bookmarks can refer to a chapter missing in a newer snapshot.
      if (selected && !data.total && location.href === address) return run(1, '');
      active = { ...params, page: data.page };
      if (page !== data.page && location.href === address) updateAddress(active);
      const title = pair ? params.people.join(' 与 ') : '「' + params.q + '」';
      if (!data.total) {
        status.dataset.state = 'empty';
        status.textContent =
          title +
          (pair
            ? params.distance === 'chapter'
              ? ' 没有共同发言的篇章。'
              : ' 没有符合间距的发言，试试「同篇发言」。'
            : ' 没有匹配结果，请更换关键词或检索字段。');
        return;
      }
      const unit = pair ? ' 组' : ' 条';
      const count =
        params.distance === 'chapter' ? '' : ' · ' + data.globalTotal.toLocaleString() + unit;
      status.dataset.state = 'ready';
      status.replaceChildren(
        make('strong', '', title),
        make('span', '', data.chapterCount.toLocaleString() + ' 篇' + count),
      );
      chapter.replaceChildren(new Option('全部篇章', ''));
      const options = document.createDocumentFragment();
      for (const item of data.chapters) {
        const label = [item.eventName, item.code, item.title, item.tag].filter(Boolean).join(' · ');
        options.append(
          new Option(
            label + (params.distance === 'chapter' ? '' : '（' + item.count + unit + '）'),
            item.id,
          ),
        );
      }
      chapter.append(options);
      chapter.value = selected;
      $('searchPage').textContent = data.page + ' / ' + data.pages;
      $('searchPage').title = data.start + '–' + data.end + ' / ' + data.total.toLocaleString();
      $('searchPrev').disabled = data.page <= 1;
      $('searchNext').disabled = data.page >= data.pages;
      results.replaceChildren(renderSearchResults(data, params, navigate));
      $('searchFilterRow').hidden = false;
    } catch (error) {
      if (ticket !== version) return;
      status.dataset.state = 'error';
      status.textContent = '检索失败，' + error.message;
    }
  }

  $('corpusForm').onsubmit = (event) => {
    event.preventDefault();
    if (matchMedia('(pointer: coarse)').matches) document.activeElement.blur();
    submit();
  };
  $('searchKeywordMode').onclick = () => {
    if (!pair) return;
    mode(false);
    clear();
  };
  $('searchPairMode').onclick = () => {
    if (pair) return;
    mode(true);
    clear();
  };
  field.onchange = distance.onchange = () => {
    hint();
    if (active) submit();
    else clear();
  };
  reset.onclick = () => {
    if (pair) {
      first.value = second.value = '';
      distance.value = 'chapter';
    } else {
      query.value = '';
      field.value = 'all';
    }
    hint();
    clear();
  };
  chapter.onchange = () => run(1, chapter.value);
  $('searchPrev').onclick = () => run(active.page - 1, active.chapter);
  $('searchNext').onclick = () => run(active.page + 1, active.chapter);
  examples.onclick = (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const { term, first: a, second: b } = button.dataset;
    mode(!term);
    if (term) {
      query.value = term;
      field.value = 'all';
    } else {
      first.value = a;
      second.value = b;
    }
    submit();
  };

  return (params = new URLSearchParams()) => {
    query.value = params.get('q') ?? '';
    field.value = ['text', 'speaker'].includes(params.get('field')) ? params.get('field') : 'all';
    first.value = params.get('first') ?? '';
    second.value = params.get('second') ?? '';
    distance.value = Object.hasOwn(distanceHints, params.get('distance'))
      ? params.get('distance')
      : 'chapter';
    mode(params.get('mode') === 'pair');
    if (pair ? first.value || second.value : query.value) {
      const page = Number(params.get('page'));
      submit(Number.isSafeInteger(page) && page > 0 ? page : 1, params.get('chapter') || '');
    } else {
      clear();
      if (!pair && matchMedia('(hover: hover)').matches) query.focus({ preventScroll: true });
    }
  };
}
