// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>
// Author: NikBel0x

const CircleHeader = (() => {
  const pick = id => document.getElementById(id)
  const node = (tag, text = '', className = '') => {
    const element = document.createElement(tag)
    element.textContent = text
    if (className) element.className = className
    return element
  }
  const defaultScanner = 'https://octrascan.io'
  const state = { circle: '', loading: null, scanner: defaultScanner, listeners: [] }
  const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's')
  const validName = name => typeof name === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name)

  const target = () => {
    const found = /oct[1-9A-HJ-NP-Za-km-z]{40,48}/.exec((pick('manage-circle-id')?.value || '').trim())
    return found ? found[0] : ''
  }
  const scannerBase = url => (typeof url === 'string' && /^https?:\/\/[^\s/?#]+/.test(url) ? url.replace(/\/+$/, '') : defaultScanner)
  const scannerLink = (base, circleId) => base + '/address.html?addr=' + encodeURIComponent(circleId)

  const parsed = value => {
    if (value && typeof value === 'object') return value
    if (typeof value !== 'string') return null
    try {
      return JSON.parse(value)
    } catch (_) {
      return null
    }
  }
  const textOf = value => (typeof value === 'string' ? value : '')
  const argOf = item => (typeof item === 'string'
    ? Object.freeze({ name: '', type: item })
    : Object.freeze({ name: textOf(item?.name), type: textOf(item?.type) || textOf(item?.kind) }))
  const argsOf = entry => {
    const list = [entry?.params, entry?.args, entry?.inputs].find(Array.isArray)
    return list ? Object.freeze(list.map(argOf)) : null
  }
  const methodsOf = (info, program) => {
    const abi = parsed(program?.abi) || parsed(info?.abi)
    const functions = Array.isArray(abi?.functions) ? abi.functions.filter(item => validName(item?.name)) : []
    const lists = [info?.methods, program?.methods].filter(Array.isArray)
    const listed = lists.find(list => list.length) || lists[0] || (functions.length ? functions : null)
    if (!listed) return null
    const abiArgs = new Map(functions.map(item => [item.name, argsOf(item)]))
    return Object.freeze(listed.filter(entry => validName(entry?.name)).map(entry => Object.freeze({
      name: entry.name,
      view: entry.view === true,
      execution: entry.execution === 'compute' ? 'compute' : 'standard',
      args: argsOf(entry) || abiArgs.get(entry.name) || null,
    })))
  }
  const programOf = (program, methods) => {
    if (program?.has_program === false || (methods && !methods.length && program?.has_program !== true)) {
      return Object.freeze({ kind: 'none', text: 'none' })
    }
    if (!methods) return Object.freeze({ kind: 'unknown', text: 'unknown, this wallet cannot read the program info' })
    const reads = methods.filter(item => item.view).length
    return Object.freeze({ kind: 'methods', text: plural(methods.length, 'method') + ' | ' + reads + ' read | ' + (methods.length - reads) + ' write' })
  }
  const ownerRefusal = (info, address, action) => {
    const owner = textOf(info?.owner)
    if (!owner) return 'cannot read the owner of this circle, ' + action + ' is refused'
    if (!address) return 'cannot read the active wallet, unlock it to ' + action
    if (owner !== address) return 'this wallet ' + address + ' is not the owner of this circle, only ' + owner + ' can ' + action
    return ''
  }
  const runtimeText = runtime => {
    if (runtime === 'octb') return 'octb | AML program'
    if (runtime.startsWith('wasm')) return runtime + ' | WebAssembly module'
    return runtime || 'unknown'
  }
  const walletText = (info, address) => {
    if (!address) return 'locked or unavailable, owner actions are refused'
    if (address === info?.owner) return 'owner'
    return 'not the owner, publishing and program changes are refused'
  }

  const show = (rows, tone) => {
    const box = pick('manage-header')
    if (!box) return
    box.dataset.state = tone
    box.replaceChildren(...rows.map(([label, value]) => {
      const line = node('div', '', 'circle-status-line')
      line.append(node('span', label, 'circle-status-label'), value instanceof Node ? value : node('span', value, 'circle-status-value'))
      return line
    }))
  }
  const circleLink = circleId => {
    const cell = node('span', '', 'circle-status-value mono')
    const link = node('a', circleId, 'circle-status-link')
    link.href = scannerLink(state.scanner, circleId)
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    cell.append(link)
    return cell
  }
  const render = view => {
    const info = view.info || {}
    show([
      ['circle', circleLink(view.circleId)],
      ['class', textOf(info.privacy_class) || 'unknown'],
      ['resource mode', textOf(info.resource_mode) || 'unknown'],
      ['runtime', runtimeText(textOf(info.runtime))],
      ['program', programOf(view.program, view.methods).text],
      ['owner', textOf(info.owner) || 'unknown'],
      ['this wallet', walletText(info, view.address)],
    ], view.address && view.address === info.owner ? 'ok' : 'error')
  }

  const fetchView = async circleId => {
    const query = encodeURIComponent(circleId)
    const [info, program, session] = await Promise.all([
      fetchJson('/api/circle/info?circle_id=' + query),
      fetchJson('/api/program/info?circle_id=' + query).catch(() => null),
      fetchJson('/api/wallet/session').catch(() => null),
    ])
    if (!info || typeof info !== 'object') throw new Error('the circle info is empty')
    return Object.freeze({ circleId, info, program, methods: methodsOf(info, program), address: textOf(session?.address) })
  }
  const read = (circleId, fresh = false) => {
    if (!fresh && state.circle === circleId && state.loading) return state.loading
    const loading = fetchView(circleId)
    state.circle = circleId
    state.loading = loading
    loading.catch(() => {
      if (state.loading === loading) state.loading = null
    })
    return loading
  }
  const notify = view => state.listeners.forEach(listener => listener(view))
  const onLoad = listener => {
    state.listeners.push(listener)
  }
  const load = async (fresh = false) => {
    const circleId = target()
    if (!circleId) {
      state.circle = ''
      state.loading = null
      show([], 'ok')
      notify(null)
      return null
    }
    show([['circle', circleId], ['status', 'reading circle info']], 'ok')
    try {
      const view = await read(circleId, fresh)
      if (target() !== circleId) return null
      render(view)
      notify(view)
      return view
    } catch (error) {
      if (target() !== circleId) return null
      show([['circle', circleLink(circleId)], ['status', 'cannot read circle info: ' + (error.message || 'request failed')]], 'error')
      notify(null)
      return null
    }
  }

  const start = async () => {
    pick('manage-circle-id')?.addEventListener('change', () => load())
    const wallet = await fetchJson('/api/wallet').catch(() => null)
    state.scanner = scannerBase(wallet?.explorer_url)
  }
  start()
  return Object.freeze({ load, read, onLoad, target, methodsOf, programOf, ownerRefusal, scannerBase, scannerLink })
})()