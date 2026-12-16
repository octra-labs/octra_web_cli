// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>
// Author: NikBel0x

const StoragePanel = (() => {
  const state = { address: '', fields: [], owner: '', own: [], values: new Map(), timers: [], busy: false };
  const pick = id => document.getElementById(id);
  const node = (tag, text = '', className = '') => {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  const addressOk = value => /^oct[1-9A-HJ-NP-Za-km-z]{40,48}$/.test(value);
  const fieldsOf = source => {
    const block = /\bstate\s*\{([\s\S]*?)\}/.exec(source || '');
    if (!block) return [];
    return block[1].split('\n')
      .map(line => /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([^\n]+?)\s*,?\s*$/.exec(line))
      .filter(Boolean)
      .map(([, name, type]) => Object.freeze({ name, type, map: /^map\s*\[/.test(type) }));
  };
  const unset = 'not set';
  const unavailable = 'unavailable';
  const shown = value => value === null || value === undefined ? unset : typeof value === 'string' ? value : JSON.stringify(value);
  const readKey = async key => {
    const reply = await api('GET', '/program/storage?address=' + encodeURIComponent(state.address) + '&key=' + encodeURIComponent(key));
    if (!reply || typeof reply !== 'object' || !Object.hasOwn(reply, 'value')) return unavailable;
    return reply.truncated ? shown(reply.value) + ' (truncated)' : shown(reply.value);
  };
  const status = text => {
    const line = pick('ct-storage-status');
    if (line) line.textContent = text;
  };
  const row = (label, value, type = '') => {
    const line = node('div', '', 'storage-row');
    line.append(node('span', label, 'storage-key'), node('span', type, 'storage-type'),
      node('span', value, [unset, unavailable].includes(value) ? 'storage-val storage-unset' : 'storage-val'));
    return line;
  };
  const mapRow = field => {
    const line = node('div', '', 'storage-row storage-map');
    const cell = node('div', '', 'storage-map-cell');
    const input = node('input', '', 'storage-entry');
    input.placeholder = 'entry key, for example an address';
    input.spellcheck = false;
    const read = node('button', 'read entry', 'storage-button');
    read.type = 'button';
    const result = node('span', '', 'storage-note');
    read.addEventListener('click', async () => {
      const key = input.value.trim();
      if (!key) return;
      result.textContent = 'reading';
      try {
        state.values.set(field.name + ':' + key, await readKey(field.name + ':' + key));
        render();
      } catch (error) {
        state.values.set(field.name + ':' + key, unavailable);
        render();
        status('read failed: ' + error.message);
      }
    });
    cell.append(input, read, result);
    line.append(node('span', field.name, 'storage-key'), node('span', field.type, 'storage-type'), cell);
    return line;
  };
  const render = () => {
    const list = pick('ct-storage-output');
    if (!list) return;
    const scalars = state.fields.filter(field => !field.map);
    const maps = state.fields.filter(field => field.map);
    const extra = [...state.values.keys()].filter(key => !state.fields.some(field => field.name === key) && !key.includes(':'));
    const entries = [...state.values.keys()].filter(key => key.includes(':'));
    const rows = [
      ...scalars.map(field => row(field.name, state.values.has(field.name) ? state.values.get(field.name) : 'not read', field.type)),
      ...maps.flatMap(field => [mapRow(field), ...entries.filter(key => key.startsWith(field.name + ':'))
        .map(key => row(key, state.values.get(key), 'entry'))]),
      ...entries.filter(key => !maps.some(field => key.startsWith(field.name + ':'))).map(key => row(key, state.values.get(key), 'key')),
      ...extra.map(key => row(key, state.values.get(key), 'key')),
    ];
    const hint = !state.address
      ? 'enter a program address or deploy a program, then load storage'
      : state.fields.length
        ? ''
        : 'the state list is known only for a program deployed from this editor, read keys by name with the field above';
    list.replaceChildren(...[
      ...(rows.length ? [node('div', '', 'storage-row storage-head')] : []),
      ...rows,
      ...(hint ? [node('div', hint, 'panel-empty')] : []),
    ]);
    const head = list.querySelector('.storage-head');
    if (head) head.append(node('span', 'key', 'storage-key'), node('span', 'type', 'storage-type'), node('span', 'value', 'storage-val'));
  };
  const load = async () => {
    const field = pick('ct-storage-addr');
    const address = field ? field.value.trim() : state.address;
    if (!addressOk(address)) {
      status('enter a valid program address');
      return;
    }
    if (address !== state.address) {
      state.address = address;
      state.values = new Map();
    }
    state.fields = address === state.owner ? state.own : [];
    if (state.busy) return;
    state.busy = true;
    status('reading storage');
    try {
      const scalars = state.fields.filter(item => !item.map).map(item => item.name);
      const keys = [...new Set([...scalars, ...[...state.values.keys()].filter(key => !state.fields.some(item => item.map && key === item.name))])];
      const values = await Promise.all(keys.map(key => readKey(key).then(value => [key, value, ''], error => [key, unavailable, error.message])));
      values.forEach(([key, value]) => state.values.set(key, value));
      render();
      const failed = values.filter(([, value]) => value === unavailable);
      const reason = (values.find(([, , message]) => message) || [])[2];
      status('read ' + new Date().toISOString().slice(11, 19) + ' UTC | ' + keys.length + ' keys'
        + (failed.length ? ' | unavailable = ' + failed.length + (reason ? ' | ' + reason : '') : ''));
    } catch (error) {
      status('storage read failed: ' + error.message);
    } finally {
      state.busy = false;
    }
  };
  const sourceText = () => {
    const files = typeof _ideProject !== 'undefined' && _ideProject && typeof _ideFiles !== 'undefined' ? _ideFiles['main.aml'] : '';
    const editor = pick('ct-source');
    return files || (editor ? editor.value : '');
  };
  const later = () => {
    state.timers.forEach(clearTimeout);
    state.timers = [3000, 8000, 15000, 30000].map(delay => setTimeout(load, delay));
  };
  const watch = (address, source) => {
    const field = pick('ct-storage-addr');
    if (field) field.value = address;
    state.address = address;
    state.owner = address;
    state.values = new Map();
    state.own = fieldsOf(source || sourceText());
    state.fields = state.own;
    render();
    status('waiting for confirmation');
    later();
  };
  const changed = address => {
    if (addressOk(address) && address === state.address) {
      status('call sent, storage refresh scheduled');
      later();
    }
  };
  const merge = storage => {
    if (!storage || typeof storage !== 'object') return;
    Object.entries(storage).forEach(([key, value]) => state.values.set(key, shown(value)));
    render();
  };
  const readOne = async () => {
    const input = pick('ct-storage-key');
    const key = input ? input.value.trim() : '';
    if (!key) return;
    const field = pick('ct-storage-addr');
    if (field && field.value.trim() !== state.address) {
      state.address = field.value.trim();
      state.values = new Map();
      state.fields = state.address === state.owner ? state.own : [];
    }
    if (!addressOk(state.address)) {
      status('enter a valid program address');
      return;
    }
    try {
      state.values.set(key, await readKey(key));
      render();
    } catch (error) {
      state.values.set(key, unavailable);
      render();
      status('read failed: ' + error.message);
    }
  };
  const start = () => {
    const loadButton = pick('ct-storage-load');
    const keyButton = pick('ct-storage-read');
    if (loadButton) loadButton.addEventListener('click', load);
    if (keyButton) keyButton.addEventListener('click', readOne);
    render();
  };
  document.addEventListener('DOMContentLoaded', start);
  return Object.freeze({ watch, changed, merge, load });
})();