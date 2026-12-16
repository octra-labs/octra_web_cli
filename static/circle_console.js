// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>
// Author: NikBel0x

const CircleConsole = (() => {
  const pick = id => document.getElementById(id)
  const node = (tag, text = '', className = '') => {
    const element = document.createElement(tag)
    element.textContent = text
    if (className) element.className = className
    return element
  }
  const state = { circle: '', methods: null, program: null, busy: false }
  const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's')

  const templateValue = type => {
    const kind = (type || '').toLowerCase()
    if (/^(u?int[0-9]*|[iu][0-9]+|credits|amount|number|integer)$/.test(kind)) return 0
    if (/^(bool|boolean|flag)$/.test(kind)) return false
    if (/^(list|array|vec)/.test(kind)) return []
    return ''
  }
  const argLabel = arg => (arg.name && arg.type ? arg.name + ': ' + arg.type : arg.name || arg.type || 'value')
  const hintOf = method => {
    const mode = (method.view ? 'read' : 'write') + (method.execution === 'compute' ? ' | compute' : '')
    if (!method.args) return method.name + ' | ' + mode + ' | the circle does not publish its arguments, the node checks them'
    return method.name + '(' + method.args.map(argLabel).join(', ') + ') | ' + mode + ' | ' + plural(method.args.length, 'argument')
  }
  const templateOf = method => JSON.stringify(method.args ? method.args.map(arg => templateValue(arg.type)) : [])
  const parseArgs = (text, method) => {
    const raw = (text || '').trim() || '[]'
    const shape = (() => {
      try {
        return AmountUnits.paramShape(raw)
      } catch (error) {
        throw new Error('arguments are not a valid JSON array: ' + (error.message || 'parse failed'))
      }
    })()
    if (method.args && shape.length !== method.args.length) {
      throw new Error(method.name + ' takes ' + plural(method.args.length, 'argument') + ', the editor has ' + shape.length)
    }
    return Object.freeze({ raw, count: shape.length })
  }
  const emptyHint = () => {
    if (!state.circle) return 'enter the circle id above to load its methods'
    if (!state.program || state.program.kind === 'unknown') return 'cannot read the methods of this circle from this wallet'
    if (state.program.kind === 'none') return 'this circle has no program, set one above to call it'
    return 'the program declares no methods'
  }

  const say = (rows, tone) => {
    const box = pick('console-status')
    if (!box) return
    box.dataset.state = tone
    box.replaceChildren(...rows.map(([label, value]) => {
      const line = node('div', '', 'circle-status-line')
      line.append(node('span', label, 'circle-status-label'), node('span', value, 'circle-status-value'))
      return line
    }))
  }
  const valueText = value => (value === undefined || value === null ? 'null' : typeof value === 'string' ? value : JSON.stringify(value))
  const showResult = (method, raw, reply) => {
    const box = pick('console-result')
    if (!box) return
    const value = reply && typeof reply === 'object' && Object.hasOwn(reply, 'result') ? reply.result : reply
    const line = node('div')
    line.append(node('span', method.name + '(' + raw.slice(1, -1).trim() + ') = '), node('strong', valueText(value)))
    const extra = reply && typeof reply === 'object' && !Array.isArray(reply)
      ? Object.entries(reply).filter(([key, item]) => key !== 'result' && (item === null || typeof item !== 'object'))
        .map(([key, item]) => node('div', key + ' = ' + String(item), 'circle-console-meta'))
      : []
    box.replaceChildren(line, ...extra)
    box.hidden = false
  }
  const hideResult = () => {
    const box = pick('console-result')
    if (!box) return
    box.replaceChildren()
    box.hidden = true
  }

  const selected = () => (state.methods || []).find(method => method.name === pick('console-method')?.value) || null
  const syncButtons = () => {
    const method = selected()
    if (pick('console-amount-row')) pick('console-amount-row').hidden = !method || method.view
    if (pick('console-read')) pick('console-read').disabled = state.busy || !method || !method.view
    if (pick('console-send')) pick('console-send').disabled = state.busy || !method || method.view
  }
  const choose = () => {
    const method = selected()
    if (pick('console-hint')) pick('console-hint').textContent = method ? hintOf(method) : emptyHint()
    if (pick('console-args')) pick('console-args').value = method ? templateOf(method) : '[]'
    syncButtons()
  }
  const fill = view => {
    state.circle = view ? view.circleId : ''
    state.methods = view ? view.methods : null
    state.program = view ? CircleHeader.programOf(view.program, view.methods) : null
    const select = pick('console-method')
    if (select) {
      select.replaceChildren(...(state.methods || []).map(method => {
        const option = node('option', method.name + ' | ' + (method.view ? 'read' : 'write') + (method.execution === 'compute' ? ' | compute' : ''))
        option.value = method.name
        return option
      }))
      select.value = state.methods && state.methods.length ? state.methods[0].name : ''
    }
    hideResult()
    say([], 'ok')
    choose()
  }

  const ready = mode => {
    const circleId = CircleHeader.target()
    if (!circleId) throw new Error('enter the circle id above')
    if (circleId !== state.circle) {
      CircleHeader.load()
      throw new Error('reading the methods of ' + circleId + ', try again in a moment')
    }
    if (!state.program || state.program.kind === 'unknown') throw new Error('cannot read the methods of this circle from this wallet')
    if (state.program.kind === 'none') throw new Error('this circle has no program, set one above first')
    const method = selected()
    if (!method) throw new Error('choose a method')
    if (mode === 'read' && !method.view) throw new Error(method.name + ' changes state, use send')
    if (mode === 'send' && method.view) throw new Error(method.name + ' is a read method, use read')
    return Object.freeze({ circleId, method, args: parseArgs(pick('console-args')?.value, method) })
  }
  const run = async (title, action) => {
    if (state.busy) return
    state.busy = true
    syncButtons()
    try {
      await action()
    } catch (error) {
      say([['action', title], ['status', error.message || 'failed']], 'error')
    } finally {
      state.busy = false
      syncButtons()
    }
  }

  const read = () => run('read', async () => {
    hideResult()
    const { circleId, method, args } = ready('read')
    say([['action', 'read ' + method.name], ['status', 'reading']], 'ok')
    const session = await fetchJson('/api/wallet/session').catch(() => null)
    const reply = await postJson('/api/program/view', { circle_id: circleId, method: method.name, params_raw: args.raw }, session)
    if (CircleHeader.target() !== circleId) throw new Error('the circle id changed during the read')
    showResult(method, args.raw, reply)
    say([['action', 'read ' + method.name], ['circle', circleId], ['status', 'done']], 'ok')
  })

  const callSession = async () => {
    const session = await fetchJson('/api/wallet/session')
    if (!CircleBridgePolicy.validCircleId(session?.address) || typeof session.generation !== 'string' || !/^[0-9]+$/.test(session.generation)) {
      throw new Error('wallet session unavailable, unlock the wallet')
    }
    return session
  }
  const estimateQuery = (circleId, body) => 'work=1&circle_id=' + encodeURIComponent(circleId)
    + '&method=' + encodeURIComponent(body.method)
    + '&params=' + encodeURIComponent(body.params_raw) + '&amount=' + encodeURIComponent(body.amount)
  const submit = async (circleId, method, raw, amount, minimum, session, round) => {
    const call = { method: method.name, params_raw: raw }
    const base = CircleBridgePolicy.callTerms(circleId, call, amount, '', minimum)
    const info = await fetchJson('/api/circle/info?' + estimateQuery(circleId, base.body))
    const estimate = CallEstimate.inspect(info.call_estimate, true)
    const ou = BigInt(estimate.ou_needed) > BigInt(minimum) ? estimate.ou_needed : minimum
    const terms = CircleBridgePolicy.callTerms(circleId, { ...call, ou }, amount, '', minimum)
    const pin = await circlePin('confirm program call', 'from: ' + session.address + '\n' + terms.text + CallEstimate.terms(estimate, ou))
    if (!pin) throw new Error('program call cancelled')
    if (CircleHeader.target() !== circleId) throw new Error('the circle id changed before signing')
    const body = { ...CallEstimate.attach(terms.body, estimate), expected_wallet: session.address, expected_generation: session.generation, pin }
    return postJson('/api/program/call', body, session).catch(error => {
      if (error.status !== 409 || !error.callEstimate || round >= 2) throw error
      return submit(circleId, method, raw, amount, minimum, session, round + 1)
    })
  }
  const send = () => run('send', async () => {
    hideResult()
    const { circleId, method, args } = ready('send')
    const amount = (pick('console-amount')?.value || '').trim() || '0'
    CircleBridgePolicy.callAmount(amount)
    say([['action', 'call ' + method.name], ['status', 'reading the node estimate']], 'ok')
    const quote = await fetchJson('/api/fee?op=circle_call')
    const minimum = String(quote?.minimum ?? '')
    const session = await callSession()
    const result = await submit(circleId, method, args.raw, amount, minimum, session, 0)
    await CircleOwner.track('console-status', 'call ' + method.name, result.tx_hash, [['circle', circleId], ['amount', amount + ' OCT']])
  })

  const start = () => {
    CircleHeader.onLoad(fill)
    pick('console-method')?.addEventListener('change', choose)
    pick('console-read')?.addEventListener('click', read)
    pick('console-send')?.addEventListener('click', send)
    document.querySelectorAll('.circle-tab[data-tab="program"]').forEach(button => button.addEventListener('click', () => {
      if (CircleHeader.target() !== state.circle) CircleHeader.load()
    }))
    choose()
  }
  start()
  return Object.freeze({ parseArgs, hintOf, templateOf })
})()