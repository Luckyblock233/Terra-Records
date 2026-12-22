import assert from 'node:assert/strict';
import test from 'node:test';
import {
  sitePath,
  legacyReaderPath,
  legacyOperatorPath,
  operatorPagePath,
  operatorPageRoute,
} from '../../src/lib/routes.js';

test('page links respect GitHub Pages base with or without a trailing slash', () => {
  for (const base of ['/Terra-Records', '/Terra-Records/']) {
    assert.equal(sitePath('reader/', base), '/Terra-Records/reader/');
    assert.equal(sitePath('', base), '/Terra-Records/');
  }
  assert.equal(sitePath('reader/', '/'), '/reader/');
});

test('operator directory links and profile sections round trip at the deployment subpath', () => {
  assert.deepEqual(operatorPageRoute(''), { id: null, kind: null });
  assert.equal(operatorPagePath(null, null, '/book/'), '/book/operators/');
  const id = 'char_002_amiya';
  for (const kind of [null, 'archive', 'modules', 'records', 'speech', 'recap']) {
    const hash = `#${id}${kind ? '/' + kind : ''}`;
    assert.equal(operatorPagePath(id, kind, '/book/'), '/book/operators/' + hash);
    assert.deepEqual(operatorPageRoute(hash), { id, kind });
  }
  assert.equal(operatorPageRoute('#../archive'), null);
  assert.equal(operatorPageRoute('#char_002_amiya/unknown'), null);
});

test('legacy operator bookmarks keep their section on the standalone page', () => {
  assert.equal(legacyOperatorPath('#operators', '/book'), '/book/operators/');
  assert.equal(
    legacyOperatorPath('#operators/char_002_amiya/modules', '/book'),
    '/book/operators/#char_002_amiya/modules',
  );
  assert.equal(legacyOperatorPath('#operators/../archive', '/book'), null);
  assert.equal(legacyOperatorPath('#any-chapter/5', '/book'), null);
});
test('old chapter, paragraph and search bookmarks move to the reader route', () => {
  for (const hash of ['#story_01', '#story_01/0', '#story_01/99', '#search']) {
    assert.equal(legacyReaderPath(hash, '/book'), '/book/reader/' + hash);
  }
  assert.equal(legacyReaderPath('#reader', '/book'), '/book/reader/');
  for (const hash of ['', '#home', '#https://example.com', '#story/NaN']) {
    assert.equal(legacyReaderPath(hash, '/book'), null);
  }
});
