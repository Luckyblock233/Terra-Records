import assert from 'node:assert/strict';
import test from 'node:test';
import { selectOperators } from '../../src/features/operators/operator-directory.js';

test('operator search combines names, aliases, IDs and professions with selected tags', () => {
  const amiya = {
    id: 'char_002_amiya',
    name: '阿米娅',
    names: ['Amiya'],
    professions: ['术师', '近卫', '医疗'],
    races: ['卡特斯'],
  };
  const other = { id: 'char_003', name: '其他', professions: ['医疗'], races: [] };
  const operators = [other, amiya];
  const search = (query, matches) => selectOperators(operators, { query, matches });
  assert.deepEqual(search('  阿米  ＡＭＩＹＡ　CHAR_002 医疗  '), [amiya]);
  assert.deepEqual(search('术师 近卫'), [amiya]);
  assert.deepEqual(
    search('医疗', (op) => op.races.includes('卡特斯')),
    [amiya],
  );
  assert.deepEqual(
    search('近卫', (op) => op === other),
    [],
  );
  assert.deepEqual(search('阿米 003'), []);
  assert.equal(search('   ').length, operators.length);
});

test('name sorting is numeric, keeps duplicate names distinct and preserves the source list', () => {
  const operators = [
    { id: 'char_2', name: 'Castle-10' },
    { id: 'char_11', name: 'Castle-3' },
    { id: 'char_3', name: 'Castle-3' },
  ];
  const result = (sort) => selectOperators(operators, { sort }).map(({ id }) => id);
  assert.deepEqual(result(), ['char_3', 'char_11', 'char_2']);
  assert.deepEqual(result('name-desc'), ['char_2', 'char_3', 'char_11']);
  assert.deepEqual(
    operators.map(({ id }) => id),
    ['char_2', 'char_11', 'char_3'],
  );
  const quoted = [{ name: '“暴躁铁皮”' }, { name: '阿米娅' }];
  assert.equal(selectOperators(quoted)[0].name, '阿米娅');
});

test('date sorting keeps unknown releases last and same-day operators in name order', () => {
  const operators = [
    { name: 'B' },
    { name: 'E', releaseDate: '2024-10-02' },
    { name: 'A', releaseDate: null },
    { name: 'D', releaseDate: '2024-10-02' },
    { name: 'C', releaseDate: '2019-04-30' },
  ];
  const result = (sort) => selectOperators(operators, { sort }).map(({ name }) => name);
  assert.deepEqual(result('earliest'), ['C', 'D', 'E', 'A', 'B']);
  assert.deepEqual(result('latest'), ['D', 'E', 'C', 'A', 'B']);
});
