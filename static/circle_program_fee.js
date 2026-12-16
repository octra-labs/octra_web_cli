// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>
// Author: NikBel0x

const CircleProgramFee = (() => {
  const walletLimit = 10000000n
  const textLimit = 65536
  const parse = length => {
    const units = (BigInt(length) + 31n) / 32n
    return units + units * units
  }
  const oct = raw => {
    const digits = raw.toString().padStart(7, '0')
    return (digits.slice(0, -6) + '.' + digits.slice(-6)).replace(/\.?0+$/, '')
  }
  const u16 = (bytes, at) => bytes[at] | (bytes[at + 1] << 8)
  const u32 = (bytes, at) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16)) + bytes[at + 3] * 16777216
  const ascii = (bytes, at) => String.fromCharCode(...bytes.subarray(at, at + 4))
  const refuse = reason => {
    throw new Error('cannot price the compiled program: ' + reason)
  }

  const codeOf = envelope => {
    if (!ArrayBuffer.isView(envelope) || envelope.length < 16 || ascii(envelope, 0) !== 'OCPG') refuse('the program envelope is not OCPG')
    const codeLength = u32(envelope, 8)
    const certLength = u32(envelope, 12)
    if (16 + codeLength + certLength !== envelope.length) refuse('the program envelope length does not match its header')
    return envelope.subarray(16, 16 + codeLength)
  }
  const constantCost = envelope => {
    const code = codeOf(envelope)
    if (code.length < 12 || ascii(code, 0) !== 'OCTB') refuse('the bytecode is not OCTB')
    const count = u16(code, 6)
    if (count > 32768) refuse('the bytecode declares more than 32768 constants')
    return Array.from({ length: count }).reduce(({ position, cost }) => {
      if (position > code.length - 5) refuse('a bytecode constant is truncated')
      const tag = code[position]
      const length = u32(code, position + 1)
      if (length > code.length - position - 5) refuse('a bytecode constant is truncated')
      if (tag === 0 && length > textLimit) refuse('an integer constant is longer than ' + textLimit + ' bytes')
      return { position: position + 5 + length, cost: tag === 0 ? cost + parse(length) : cost }
    }, { position: 12, cost: 0n }).cost
  }

  const chosen = (minimum, work, parts) => {
    const ou = work > minimum ? work : minimum
    if (ou > walletLimit) {
      throw new Error('the program needs ' + ou + ' ou (' + oct(ou) + ' OCT), over the wallet limit of ' + walletLimit
        + ' ou (' + oct(walletLimit) + ' OCT) for one transaction | network minimum ' + minimum + ' ou | ' + parts)
    }
    return ou
  }
  const wasm = (minimum, codeB64) => {
    const load = BigInt(codeB64.length) * 16n
    const ou = chosen(minimum, load, 'code load ' + load + ' ou')
    return Object.freeze({
      ou,
      rows: [
        ['network minimum', minimum + ' ou'],
        ['code load', '16 x ' + codeB64.length + ' = ' + load + ' ou'],
        ['chosen fee', ou + ' ou, the larger of the network minimum and the code load'],
      ],
    })
  }
  const aml = (minimum, codeB64, sourceBytes, envelope) => {
    if (sourceBytes > textLimit) throw new Error('the AML source is ' + sourceBytes + ' bytes, the node prices at most ' + textLimit + ' bytes per source')
    const load = BigInt(codeB64.length) * 16n
    const source = parse(sourceBytes)
    const sourceWork = 4n * source
    const constants = constantCost(envelope)
    const work = load + sourceWork + constants
    const ou = chosen(minimum, work, 'code load ' + load + ' ou | source work ' + sourceWork + ' ou | code constants ' + constants + ' ou')
    return Object.freeze({
      ou,
      rows: [
        ['network minimum', minimum + ' ou'],
        ['code load', '16 x ' + codeB64.length + ' = ' + load + ' ou'],
        ['source work', '4 x ' + source + ' = ' + sourceWork + ' ou for ' + sourceBytes + ' bytes of AML'],
        ['code constants', constants + ' ou'],
        ['chosen fee', ou + ' ou, the larger of the network minimum and code load + source work + code constants (' + work + ' ou)'],
      ],
    })
  }

  return Object.freeze({ walletLimit, parse, constantCost, wasm, aml })
})()

if (typeof module !== 'undefined' && module.exports) {
  module.exports = CircleProgramFee
}