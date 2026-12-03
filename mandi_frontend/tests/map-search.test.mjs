import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'node_modules/.cache/mandi-map-search-tests');
await fs.mkdir(out, {recursive: true});
await fs.writeFile(path.join(out, 'stubs.mjs'), `
let open = false;
export const listeners = new Map();
export function reset() { open = false; listeners.clear(); }
export const useState = () => [open, value => { open = value; }];
export const useRef = () => ({current: {focus() {}, contains() { return false; }}});
export const useId = () => 'search-results';
export const useEffect = callback => { callback(); };
export const useTranslation = () => ({t: value => value});
export const Button = 'button';
export const Input = 'input';
export const choiceLabel = value => value;
export const TYPE_COLORS = {};
`);
let source = await fs.readFile(path.join(root, 'src/features/establishments/EstablishmentsMapSearch.tsx'), 'utf8');
for (const module of ['react', 'react-i18next', '@/components/ui/button', '@/components/ui/input', '@/features/shared/labels', './map-markers']) {
  source = source.replaceAll(`"${module}"`, '"./stubs.mjs"');
}
await fs.writeFile(path.join(out, 'search.mjs'), ts.transpileModule(source, {
  compilerOptions: {module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2023},
}).outputText);
const {default: Search} = await import(path.join(out, 'search.mjs'));
const {reset, listeners} = await import(path.join(out, 'stubs.mjs'));

function find(node, predicate) {
  if (!node || typeof node !== 'object') return undefined;
  if (predicate(node)) return node;
  for (const child of [node.props?.children].flat(Infinity)) {
    const found = find(child, predicate);
    if (found) return found;
  }
}

function setup() {
  reset();
  globalThis.Node = class {};
  globalThis.document = {
    addEventListener: (type, callback) => listeners.set(type, callback),
    removeEventListener: type => listeners.delete(type),
  };
  const selected = [];
  const row = {id: 'a', name: 'Example pharmacy', kind: 'pharmacy', latitude: 34.5, longitude: 69.2};
  const props = {search: 'Example', results: [row], onSearchChange: value => { props.search = value; }, onSelect: row => selected.push(row)};
  const render = () => Search(props);
  const input = tree => find(tree, node => node.type === 'input');
  const results = tree => find(tree, node => node.props?.id === 'search-results');
  return {row, props, selected, render, input, results};
}

test('map search results survive outside pointer clicks and focus changes', () => {
  const s = setup();
  s.input(s.render()).props.onFocus();
  assert.ok(s.results(s.render()));
  for (const type of ['pointerdown', 'focusin']) {
    listeners.get(type)?.({target: new Node()});
    assert.ok(s.results(s.render()), `results remain visible after ${type}`);
  }
  assert.equal(s.props.search, 'Example');
});

test('map search closes on Escape, result selection, and clear', () => {
  const s = setup();
  s.input(s.render()).props.onFocus();
  s.render().props.onKeyDown({key: 'Escape', preventDefault() {}, stopPropagation() {}});
  assert.equal(s.results(s.render()), undefined);
  assert.equal(s.props.search, 'Example');

  s.input(s.render()).props.onClick();
  const result = find(s.render(), node => node.props?.className === 'establishments-map-search-result');
  result.props.onClick();
  assert.deepEqual(s.selected, [s.row]);
  assert.equal(s.props.search, s.row.name);
  assert.equal(s.results(s.render()), undefined);

  s.input(s.render()).props.onClick();
  find(s.render(), node => node.props?.['aria-label'] === 'Clear search').props.onClick();
  assert.equal(s.props.search, '');
  assert.equal(s.results(s.render()), undefined);
});
