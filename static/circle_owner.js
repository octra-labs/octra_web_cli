// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>
// Author: NikBel0x

const CircleOwner = (() => {
  const pick = id => document.getElementById(id)
  const node = (tag, text = '', className = '') => {
    const element = document.createElement(tag)
    element.textContent = text
    if (className) element.className = className
    return element
  }
  const explorer = { url: '' }
  const mimeTypes = Object.freeze({
    html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json',
    txt: 'text/plain', md: 'text/markdown', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg',
    jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', wasm: 'application/wasm',
  })
  const mimeOf = path => mimeTypes[(path.split('.').pop() || '').toLowerCase()] || 'application/octet-stream'
  const escapeText = text => text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)
  const homePage = (title, text) => [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeText(title)}</title>`,
    '<style>body{margin:0;background:#f6f7f9;color:#2c3e50;font:15px/1.6 Tahoma,Arial,sans-serif}',
    'main{max-width:720px;margin:48px auto;padding:0 20px}h1{color:#3b567f;font-size:26px;margin:0 0 16px}',
    'p{white-space:pre-wrap;margin:0}</style></head>',
    `<body><main><h1>${escapeText(title)}</h1><p>${escapeText(text)}</p></main></body></html>`,
  ].join('')

  const lines = (box, rows, state) => {
    if (!box) return
    box.dataset.state = state
    box.replaceChildren(...rows.map(([label, value]) => {
      const line = node('div', '', 'circle-status-line')
      line.append(node('span', label, 'circle-status-label'), value instanceof Node ? value : node('span', value, 'circle-status-value'))
      return line
    }))
  }
  const validHash = hash => /^[a-f0-9]{64}$/.test(hash || '')
  const hashNode = hash => {
    if (!validHash(hash)) return node('span', hash || 'unknown', 'circle-status-value')
    if (!explorer.url) return node('span', hash, 'circle-status-value mono')
    const cell = node('span', '', 'circle-status-value mono')
    const link = node('a', hash, 'circle-status-link')
    link.href = explorer.url + '/tx.html?hash=' + hash
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    cell.append(link)
    return cell
  }
  const fileNode = (label, hash, text) => {
    const cell = node('span', label + ' | ' + text + ' | ', 'circle-status-value')
    cell.append(hashNode(hash))
    return cell
  }
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's')

  const finalStatuses = Object.freeze(['rejected', 'dropped', 'replaced', 'unaccepted', 'discarded'])
  const waiting = Object.freeze({ state: 'pending', text: 'waiting for confirmation' })
  const reasonOf = (record, status) => record.reject_reason || record.reason || record.error_type
    || (record.error && (record.error.reason || record.error.type)) || status
  const readStatus = async hash => {
    const record = await fetchJson('/api/tx?hash=' + hash).catch(() => null)
    const status = record && (record.status || record.tx_status)
    if (status === 'confirmed') return { state: 'confirmed', text: 'confirmed' + (record.epoch ? ' in epoch ' + record.epoch : '') }
    if (finalStatuses.includes(status)) return { state: status, text: status + ': ' + reasonOf(record, status) }
    return waiting
  }
  const tally = results => Object.entries(results.reduce((counts, result) => ({ ...counts, [result.state]: (counts[result.state] || 0) + 1 }), {}))
    .map(([state, count]) => (state === 'pending' ? 'waiting' : state) + ' = ' + count).join(' | ')
  const outcome = results => (results.find(result => result.state !== 'confirmed') || { state: 'confirmed' }).state

  const track = async (boxId, title, hashes, extra = []) => {
    const box = pick(boxId)
    const entries = Array.isArray(hashes) ? hashes : [['transaction', hashes]]
    const show = (results, note = '') => {
      const failed = results.some(result => !['confirmed', 'pending'].includes(result.state))
      const rows = entries.length === 1
        ? [['action', title], ['transaction', hashNode(entries[0][1])], ...extra, ['status', note || results[0].text]]
        : [['action', title], ...extra, ['status', note || tally(results) + ' | transactions = ' + results.length],
          ...entries.map(([label, hash], index) => ['file', fileNode(label, hash, results[index].text)])]
      lines(box, rows, failed || note ? 'error' : 'ok')
    }
    const poll = async (attempt, results) => {
      if (!results.some(result => result.state === 'pending')) {
        show(results)
        return outcome(results)
      }
      if (attempt >= 60) {
        show(results, 'not confirmed yet, check the ' + (entries.length === 1 ? 'transaction' : 'transactions') + ' later')
        return 'pending'
      }
      show(results.map(result => (attempt && result.state === 'pending' ? { ...result, text: result.text + ', check ' + attempt } : result)))
      await pause(3000)
      const next = await entries.reduce(async (done, [, hash], index) => {
        const list = await done
        return [...list, results[index].state === 'pending' ? await readStatus(hash) : results[index]]
      }, Promise.resolve([]))
      return poll(attempt + 1, next)
    }
    return poll(0, entries.map(([, hash]) => (validHash(hash) ? waiting : { state: 'unknown', text: 'no transaction hash returned' })))
  }

  const plans = async (circleId, files) => Promise.all(files.map(async file => {
    const asset = { circle_id: circleId, path: file.path, content_type: file.type, body_b64: bytesToBase64(file.bytes), encoding: 'identity' }
    const plan = await CircleAssetChunks.plan(asset, { decode: base64ToBytes, encode: bytesToBase64, utf8: utf8Bytes, sha256: sha256Hex })
    const mainFee = String(circleAssetFeeOfCiphertextB64(plan.asset.body_b64))
    const chunkFees = plan.direct ? [] : plan.chunks.map(chunk => String(circleAssetFeeOfCiphertextB64({ length: 4 * Math.ceil(chunk.size_bytes / 3) })))
    return { file, plan, mainFee, chunkFees }
  }))
  const feeTerms = fees => {
    const terms = fees.map(fee => CircleBridgePolicy.paymentTerms(fee, '0', 1, fee))
    if (terms.length === 1) return terms[0]
    const oct = raw => AmountUnits.format(raw, 6)
    const total = fees.reduce((sum, fee) => sum + BigInt(fee), 0n).toString()
    const largest = fees.reduce((top, fee) => (BigInt(fee) > BigInt(top) ? fee : top))
    return [
      'fee per transaction: up to ' + largest + ' ou (' + oct(largest) + ' OCT)',
      'total fee: ' + total + ' ou (' + oct(total) + ' OCT)',
      'total OCT debit: ' + oct(total),
    ].join('\n')
  }
  const sealedPlans = async (circleId, files, secret) => {
    const cache = new Map()
    return Promise.all(files.map(async file => {
      const sealed = await encryptSealedBytes(circleId, secret.keyId, secret.passphrase, file.bytes, '', 'keyed', cache)
      if (sealed.ciphertext_b64.length > circleAssetMaxB64Bytes) {
        throw new Error('cannot upload ' + file.path + ': the encrypted file is over 32 MiB, the limit of one transaction')
      }
      return { file, sealed, mainFee: String(circleAssetFeeOfCiphertextB64(sealed.ciphertext_b64)), chunkFees: [] }
    }))
  }
  const sendSealed = async (circleId, item, secret, pin, session, sent) => {
    const result = await postJson('/api/circle/asset_encrypted', {
      circle_id: circleId, path: item.file.path, content_type: item.file.type, encoding: 'identity', key_id: secret.keyId,
      plaintext_hash: item.sealed.plaintext_hash, padding_class: '', ciphertext_b64: item.sealed.ciphertext_b64, ou: item.mainFee, pin,
    }, session)
    sent.push([item.file.path, result.tx_hash])
  }
  const send = async (circleId, item, pin, session, sent) => {
    const chunks = item.plan.direct ? [] : item.plan.chunks
    await chunks.reduce(async (done, chunk, index) => {
      await done
      const part = await postJson('/api/circle/asset_plain', {
        circle_id: circleId, path: chunk.path, content_type: chunk.content_type, encoding: chunk.encoding,
        body_b64: bytesToBase64(item.plan.raw.subarray(chunk.offset, chunk.offset + chunk.size_bytes)), ou: item.chunkFees[index], pin,
      }, session)
      sent.push([item.file.path + ' part ' + (index + 1) + ' of ' + chunks.length, part.tx_hash])
    }, Promise.resolve())
    const result = await postJson('/api/circle/asset_plain', { ...item.plan.asset, ou: item.mainFee, pin }, session)
    sent.push([item.file.path, result.tx_hash])
  }

  const uploadMode = info => {
    const mode = info && info.resource_mode
    if (mode === 'sealed_read') return 'sealed'
    if (mode === 'public_resources') return 'plain'
    throw new Error('circle resource mode is ' + (mode || 'unknown') + ', this page uploads only to public_resources and sealed_read circles')
  }
  const clearPassphrase = () => {
    const field = pick('manage-passphrase')
    if (field) field.value = ''
  }
  const takeSecret = () => {
    const passphrase = pick('manage-passphrase')?.value || ''
    const keyId = (pick('manage-key-id')?.value || '').trim()
    if (!passphrase) {
      if (pick('manage-sealed')) pick('manage-sealed').hidden = false
      throw new Error('this circle is sealed_read: enter the read passphrase above, files are encrypted with it in this browser before upload')
    }
    if (!/^[A-Za-z0-9._:-]{1,64}$/.test(keyId)) throw new Error('the key id must be 1 to 64 letters, digits or . _ : -')
    return Object.freeze({ passphrase, keyId })
  }
  const skippedText = skipped => {
    const count = reason => skipped.filter(([, why]) => why === reason).length
    const kinds = [['empty', 'empty file'], ['hidden', 'hidden file']]
      .filter(([reason]) => count(reason))
      .map(([reason, word]) => plural(count(reason), word))
    const names = skipped.slice(0, 4).map(([path]) => path).join(', ') + (skipped.length > 4 ? ' and ' + (skipped.length - 4) + ' more' : '')
    return kinds.join(', ') + ': ' + names
  }

  const target = () => {
    const value = (pick('manage-circle-id')?.value || '').trim()
    const found = /oct[1-9A-HJ-NP-Za-km-z]{40,48}/.exec(value)
    return found ? found[0] : ''
  }
  const publish = async (label, load) => {
    const circleId = target()
    const box = pick('manage-status')
    if (!circleId) {
      lines(box, [['error', 'enter the circle id you own']], 'error')
      return
    }
    const sent = []
    try {
      lines(box, [['action', label], ['status', 'reading circle info']], 'ok')
      const info = await fetchJson('/api/circle/info?circle_id=' + encodeURIComponent(circleId)).catch(error => {
        throw new Error('cannot read circle info: ' + (error.message || 'request failed'))
      })
      const mode = uploadMode(info)
      const session = await fetchJson('/api/wallet/session').catch(() => null)
      const refusal = CircleHeader.ownerRefusal(info, session && session.address, 'publish to it')
      if (refusal) throw new Error(refusal)
      const secret = mode === 'sealed' ? takeSecret() : null
      const { files, skipped } = await load()
      if (!files.length) throw new Error('no files left to upload' + (skipped.length ? ', skipped ' + skippedText(skipped) : ''))
      const notes = skipped.length ? [['skipped', skippedText(skipped)]] : []
      lines(box, [['action', label], ['status', (secret ? 'encrypting ' : 'preparing ') + plural(files.length, 'file')], ...notes], 'ok')
      const items = secret ? await sealedPlans(circleId, files, secret) : await plans(circleId, files)
      const fees = items.flatMap(item => [...item.chunkFees, item.mainFee])
      const terms = feeTerms(fees)
      const size = files.reduce((sum, file) => sum + file.bytes.length, 0)
      const listing = files.slice(0, 8).map(file => file.path).join('\n') + (files.length > 8 ? '\nand ' + (files.length - 8) + ' more' : '')
      const skippedLine = skipped.length ? 'skipped ' + skippedText(skipped) + '\n' : ''
      const sealedLine = secret ? 'encrypted for sealed_read with key id ' + secret.keyId + '\n' : ''
      const pin = await circlePin('confirm circle files',
        `enter PIN to publish ${plural(files.length, 'file')} (${size} bytes) to ${circleId}\n${sealedLine}${listing}\n${skippedLine}transactions: ${fees.length}\n` + terms)
      if (!pin) throw new Error(label + ' cancelled')
      await items.reduce(async (done, item, index) => {
        await done
        lines(box, [['action', label], ['status', 'sending ' + (index + 1) + ' of ' + items.length + ': ' + item.file.path]], 'ok')
        await (secret ? sendSealed(circleId, item, secret, pin, session, sent) : send(circleId, item, pin, session, sent))
      }, Promise.resolve())
      const paths = items.map(item => item.file.path)
      const opening = circleUriOf(circleId, paths.includes('/index.html') ? '/index.html' : paths[paths.length - 1])
      const reading = secret ? [['read', 'open it with the read passphrase in the circle browser']] : []
      const result = await track('manage-status', label, sent, [['files', String(items.length)], ['open', opening], ...reading, ...notes])
      if (result === 'confirmed' && pick('circle-id')) pick('circle-id').value = opening
    } catch (error) {
      lines(box, [['action', label], ['status', error.message || 'failed'], ...sent.map(([path, hash]) => ['sent', fileNode(path, hash, 'submitted')])], 'error')
    } finally {
      clearPassphrase()
    }
  }
  const publishHome = () => {
    const title = (pick('home-title')?.value || '').trim() || 'my circle'
    const text = (pick('home-text')?.value || '').trim()
    return publish('publish home page', async () => ({ files: [{ path: '/index.html', type: 'text/html', bytes: utf8Bytes(homePage(title, text)) }], skipped: [] }))
  }
  const relative = file => {
    const parts = (file.webkitRelativePath || file.name).split('/').filter(Boolean)
    return '/' + (file.webkitRelativePath && parts.length > 1 ? parts.slice(1) : parts).join('/')
  }
  const hidden = path => path.split('/').some(part => part.startsWith('.') && part !== '.' && part !== '..')
  const pathProblem = path => {
    if (path === '/') return 'is the circle root, add a file name'
    if (/[%?#]/.test(path)) return 'contains %, ? or #, which the network decodes or the oct:// address cuts off'
    if (path.split('/').includes('..')) return 'contains a .. segment'
    if (/[\u0000-\u001f\u007f]/.test(path)) return 'contains control characters'
    if (/\p{Cs}/u.test(path)) return 'is not valid text'
    if (utf8Bytes(path).length > 1024) return 'is longer than 1024 bytes'
    return ''
  }
  const publishFiles = () => {
    const picked = [...(pick('manage-file')?.files || []), ...(pick('manage-folder')?.files || [])]
    if (!picked.length) {
      lines(pick('manage-status'), [['error', 'choose files or a folder']], 'error')
      return
    }
    const single = picked.length === 1 ? (pick('manage-path')?.value || '').trim() : ''
    return publish('upload files', async () => {
      const entries = picked.map(file => ({ file, path: normalizeAssetPath(single || relative(file)) }))
      const skipped = entries.filter(entry => hidden(entry.path) || !entry.file.size)
        .map(entry => [entry.path, hidden(entry.path) ? 'hidden' : 'empty'])
      const kept = entries.filter(entry => !hidden(entry.path) && entry.file.size)
      const bad = kept.map(entry => [entry.path, pathProblem(entry.path)]).find(([, problem]) => problem)
      if (bad) throw new Error('cannot upload ' + bad[0] + ': the path ' + bad[1])
      const files = await Promise.all(kept.map(async ({ file, path }) => ({ path, type: file.type || mimeOf(path), bytes: new Uint8Array(await file.arrayBuffer()) })))
      return { files, skipped }
    })
  }
  const choose = circleId => {
    const field = pick('manage-circle-id')
    if (field) field.value = circleId
    if (field && typeof field.dispatchEvent === 'function') field.dispatchEvent(new Event('change'))
    const section = pick('circle-manage')
    if (section) section.open = true
  }
  const sealedView = { circle: '' }
  const syncSealed = view => {
    const circleId = view ? view.circleId : ''
    if (sealedView.circle && circleId !== sealedView.circle) clearPassphrase()
    sealedView.circle = circleId
    if (pick('manage-sealed')) pick('manage-sealed').hidden = !view || view.info.resource_mode !== 'sealed_read'
  }
  const start = async () => {
    CircleHeader.onLoad(syncSealed)
    const wallet = await fetchJson('/api/wallet').catch(() => null)
    explorer.url = wallet && typeof wallet.explorer_url === 'string' ? wallet.explorer_url.replace(/\/+$/, '') : ''
    pick('home-publish')?.addEventListener('click', publishHome)
    pick('manage-upload')?.addEventListener('click', publishFiles)
    pick('manage-file')?.addEventListener('change', () => {
      const files = pick('manage-file').files
      const path = pick('manage-path')
      if (path) path.disabled = files.length > 1
      if (files.length === 1 && path && !path.value.trim()) path.value = '/' + files[0].name
    })
  }
  start()
  return Object.freeze({ track, choose })
})()