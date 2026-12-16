// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>
// Author: NikBel0x

const CircleProgram = (() => {
  const pick = id => document.getElementById(id)
  const node = (tag, text = '', className = '') => {
    const element = document.createElement(tag)
    element.textContent = text
    if (className) element.className = className
    return element
  }
  const wasmRuntime = 'wasm_v1'
  const runtimes = Object.freeze({ octb: 'AML program (runtime octb)', [wasmRuntime]: 'WebAssembly module (runtime ' + wasmRuntime + ')' })
  const state = { runtime: '', checked: null, circle: '', info: null }

  const wasmSummary = bytes => {
    if (bytes.length < 8 || bytes[0] !== 0 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
      throw new Error('the file is not a wasm module')
    }
    const cursor = { at: 8 }
    const byte = () => {
      if (cursor.at >= bytes.length) throw new Error('wasm module is truncated')
      return bytes[cursor.at++]
    }
    const u32 = () => {
      const step = (value, shift) => {
        const next = byte()
        const total = value + (next & 0x7f) * 2 ** shift
        return next & 0x80 ? step(total, shift + 7) : total
      }
      return step(0, 0)
    }
    const name = () => {
      const length = u32()
      const text = new TextDecoder().decode(bytes.subarray(cursor.at, cursor.at + length))
      cursor.at += length
      return text
    }
    const kinds = ['func', 'table', 'memory', 'global']
    const found = { imports: [], exports: [], functions: 0 }
    const section = () => {
      const id = byte()
      const size = u32()
      const end = cursor.at + size
      if (id === 2) {
        const count = u32()
        found.imports = Array.from({ length: count }, () => {
          const item = name() + '.' + name()
          const kind = byte()
          const limits = () => {
            const flag = byte()
            u32()
            if (flag & 1) u32()
          }
          if (kind === 0) u32()
          if (kind === 1) {
            byte()
            limits()
          }
          if (kind === 2) limits()
          if (kind === 3) {
            byte()
            byte()
          }
          return item
        })
      }
      if (id === 3) found.functions = u32()
      if (id === 7) {
        const count = u32()
        found.exports = Array.from({ length: count }, () => {
          const label = name()
          const kind = kinds[byte()] || 'other'
          u32()
          return label + ' (' + kind + ')'
        })
      }
      cursor.at = end
    }
    const sections = { [Symbol.iterator]: () => ({ next: () => (cursor.at < bytes.length ? { done: false, value: section() } : { done: true }) }) }
    Array.from(sections)
    return found
  }

  const networkFee = async op => {
    const quote = await fetchJson('/api/fee?op=' + op)
    const value = String(quote?.minimum || '')
    if (!/^[1-9][0-9]*$/.test(value)) throw new Error('the network fee for ' + op + ' is unavailable')
    return value
  }

  const abiOf = value => {
    if (typeof value !== 'string') return value || null
    try {
      return JSON.parse(value)
    } catch (_) {
      return null
    }
  }
  const compile = async source => {
    if (!source.trim()) throw new Error('AML source is empty')
    const session = await fetchJson('/api/wallet/session')
    const result = await postJson('/api/contract/compile-aml', { source, program: true }, session)
    if (!result || typeof result.deploy_payload !== 'string') throw new Error('the compiler returned no program package')
    const abi = abiOf(result.abi)
    const methods = Array.isArray(abi?.functions) ? abi.functions : []
    return Object.freeze({
      runtime: 'octb',
      code_b64: result.deploy_payload,
      sourceBytes: new TextEncoder().encode(source).length,
      envelope: result.program_envelope,
      facts: [
        ['runtime', runtimes.octb],
        ['compiler', String(result.version || 'unknown')],
        ['bytecode', String(result.size || 0) + ' bytes, ' + String(result.instructions || 0) + ' instructions'],
        ['methods', methods.length ? methods.map(item => item.name + (item.view ? ' (read)' : '')).join(', ') : 'none declared'],
      ],
    })
  }

  const wasm = async file => {
    if (!file) throw new Error('choose a .wasm file')
    const bytes = new Uint8Array(await file.arrayBuffer())
    const summary = wasmSummary(bytes)
    return Object.freeze({
      runtime: wasmRuntime,
      code_b64: bytesToBase64(bytes),
      facts: [
        ['runtime', runtimes[wasmRuntime]],
        ['module', bytes.length + ' bytes, ' + summary.functions + ' functions'],
        ['imports', summary.imports.length ? summary.imports.join(', ') : 'none'],
        ['exports', summary.exports.length ? summary.exports.join(', ') : 'none'],
      ],
    })
  }

  const facts = (box, rows) => {
    if (!box) return
    box.hidden = !rows.length
    box.replaceChildren(...rows.map(([label, value]) => {
      const line = node('div', '', 'circle-status-line')
      line.append(node('span', label, 'circle-status-label'), node('span', value, 'circle-status-value'))
      return line
    }))
  }
  const say = (box, rows, tone) => {
    if (!box) return
    box.dataset.state = tone
    facts(box, rows)
    box.hidden = false
  }

  const readText = async input => {
    const file = input?.files?.[0]
    return file ? file.text() : ''
  }
  const envelopeBytes = text => {
    if (typeof text !== 'string' || !text) throw new Error('cannot price the compiled program: the compiler returned no program envelope')
    try {
      return base64ToBytes(text)
    } catch (_) {
      throw new Error('cannot price the compiled program: the program envelope is not base64')
    }
  }
  const prepare = async (kind, sourceId, amlFileId, wasmFileId, op) => {
    const typed = (pick(sourceId)?.value || '').trim()
    const program = kind === 'wasm'
      ? await wasm(pick(wasmFileId)?.files?.[0])
      : await compile(typed || await readText(pick(amlFileId)))
    const minimum = BigInt(await networkFee(op))
    const fee = program.runtime === wasmRuntime
      ? CircleProgramFee.wasm(minimum, program.code_b64)
      : CircleProgramFee.aml(minimum, program.code_b64, program.sourceBytes, envelopeBytes(program.envelope))
    return Object.freeze({ runtime: program.runtime, code_b64: program.code_b64, facts: [...program.facts, ...fee.rows], ou: fee.ou.toString() })
  }

  const circleId = () => {
    const found = /oct[1-9A-HJ-NP-Za-km-z]{40,48}/.exec((pick('manage-circle-id')?.value || '').trim())
    return found ? found[0] : ''
  }
  const showRuntime = runtime => {
    state.runtime = runtime
    const label = pick('program-runtime')
    if (label) label.textContent = runtime ? 'this circle runs ' + (runtimes[runtime] || runtime) : 'enter the circle id above to see its runtime'
    if (pick('program-aml')) pick('program-aml').hidden = runtime === wasmRuntime
    if (pick('program-wasm')) pick('program-wasm').hidden = runtime !== wasmRuntime
  }
  const refresh = async () => {
    const id = circleId()
    if (id === state.circle) return
    state.circle = ''
    state.checked = null
    state.info = null
    if (pick('program-set')) pick('program-set').disabled = true
    facts(pick('program-summary'), [])
    showRuntime('')
    if (!id) return
    const info = await fetchJson('/api/circle/info?circle_id=' + encodeURIComponent(id)).catch(() => null)
    if (circleId() !== id) return
    if (!info || typeof info.runtime !== 'string' || !info.runtime) {
      if (pick('program-runtime')) pick('program-runtime').textContent = 'cannot read the runtime of this circle, check the circle id'
      return
    }
    state.circle = id
    state.info = info
    showRuntime(info.runtime)
  }
  const ownerCheck = async () => {
    const session = await fetchJson('/api/wallet/session').catch(() => null)
    const refusal = CircleHeader.ownerRefusal(state.info, session && session.address, 'set the program')
    if (refusal) throw new Error(refusal)
    return session
  }

  const check = async () => {
    const box = pick('program-status')
    try {
      await refresh()
      if (!circleId()) throw new Error('enter the circle id above')
      if (!state.runtime) throw new Error('cannot read the runtime of this circle, check the circle id and try again')
      await ownerCheck()
      say(box, [['action', 'check program'], ['status', state.runtime === wasmRuntime ? 'reading module' : 'compiling']], 'ok')
      const kind = state.runtime === wasmRuntime ? 'wasm' : 'aml'
      state.checked = await prepare(kind, 'program-source', 'program-aml-file', 'program-wasm-file', 'circle_program_update')
      facts(pick('program-summary'), state.checked.facts)
      say(box, [['action', 'check program'], ['status', 'ready to set, review the summary above']], 'ok')
      if (pick('program-set')) pick('program-set').disabled = false
    } catch (error) {
      state.checked = null
      if (pick('program-set')) pick('program-set').disabled = true
      say(box, [['action', 'check program'], ['status', error.message || 'check failed']], 'error')
    }
  }

  const apply = async () => {
    const box = pick('program-status')
    const id = circleId()
    const checked = state.checked
    if (!id || !checked) {
      say(box, [['action', 'set program'], ['status', 'check the program first']], 'error')
      return
    }
    try {
      if (state.circle !== id) throw new Error('the circle id changed, check the program again')
      const session = await ownerCheck()
      const pin = await circlePin('confirm circle program',
        `enter PIN to set the program of ${id}\n${checked.facts.map(([label, value]) => label + ': ' + value).join('\n')}\n` +
        CircleBridgePolicy.paymentTerms(checked.ou, '0', 1, checked.ou))
      if (!pin) throw new Error('set program cancelled')
      const result = await postJson('/api/circle/program_update', { circle_id: id, code_b64: checked.code_b64, ou: checked.ou, pin }, session)
      if (pick('program-set')) pick('program-set').disabled = true
      const outcome = await CircleOwner.track('program-status', 'set program', result.tx_hash, [['circle', id]])
      if (outcome === 'confirmed' && CircleHeader.target() === id) CircleHeader.load(true)
    } catch (error) {
      say(box, [['action', 'set program'], ['status', error.message || 'failed']], 'error')
    }
  }

  const deployKind = () => pick('deploy-program')?.value || 'none'
  const syncDeploy = () => {
    const kind = deployKind()
    if (pick('deploy-program-aml')) pick('deploy-program-aml').hidden = kind !== 'aml'
    if (pick('deploy-program-wasm')) pick('deploy-program-wasm').hidden = kind !== 'wasm'
    document.querySelectorAll('#deploy-program-options li').forEach(item => {
      item.classList.toggle('is-current', item.dataset.value === kind)
    })
  }
  const forDeploy = async () => {
    const kind = deployKind()
    if (kind === 'none') return Object.freeze({ runtime: 'octb', code_b64: null, ou: await networkFee('deploy_circle'), facts: [['program', 'none, add one later']] })
    return prepare(kind, 'deploy-source', 'deploy-aml-file', 'deploy-wasm-file', 'deploy_circle')
  }

  const tabs = () => {
    const buttons = [...document.querySelectorAll('.circle-tab')]
    const panels = document.querySelector('.circle-tab-panels')
    const open = name => {
      if (panels) panels.dataset.active = name
      buttons.forEach(button => {
        const active = button.dataset.tab === name
        button.classList.toggle('active', active)
        button.setAttribute('aria-selected', String(active))
      })
      document.querySelectorAll('.circle-tab-panel').forEach(panel => {
        panel.hidden = panel.dataset.tab !== name
      })
      if (name === 'program') refresh()
    }
    buttons.forEach(button => button.addEventListener('click', () => open(button.dataset.tab)))
    open('home')
  }

  const start = () => {
    tabs()
    pick('program-check')?.addEventListener('click', check)
    pick('program-set')?.addEventListener('click', apply)
    pick('manage-circle-id')?.addEventListener('change', refresh)
    pick('deploy-program')?.addEventListener('change', syncDeploy)
    const inputs = ['program-source', 'program-aml-file', 'program-wasm-file']
    inputs.forEach(id => pick(id)?.addEventListener('input', () => {
      state.checked = null
      if (pick('program-set')) pick('program-set').disabled = true
    }))
    showRuntime('')
    syncDeploy()
  }
  start()
  return Object.freeze({ forDeploy, refresh })
})()