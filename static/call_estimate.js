// SPDX-License-Identifier: BSD-3-Clause
// Copyright (c) 2023-2026 Octra Labs <dev@octra.org>
// Author: NikBel0x

const CallEstimate = (() => {
  const decimal = (value, positive) => typeof value === 'string'
    && (positive ? /^[1-9][0-9]*$/.test(value) : /^(0|[1-9][0-9]*)$/.test(value));
  const root = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  const inspect = (estimate, circle = false) => {
    if (!estimate || typeof estimate !== 'object' || Array.isArray(estimate)
      || !root(estimate.parent_root) || !Number.isSafeInteger(estimate.parent_epoch)
      || estimate.parent_epoch < 0 || !decimal(estimate.work, false)
      || !decimal(estimate.work_per_raw, true) || (circle && !decimal(estimate.work_cap, true))
      || !decimal(estimate.ou_needed, true)) {
      throw new Error('Invalid call work estimate');
    }
    const hasChecks = Object.hasOwn(estimate, 'checks');
    const hasPrice = Object.hasOwn(estimate, 'check_price');
    if (hasChecks !== hasPrice || (hasChecks && (!Number.isSafeInteger(estimate.checks)
      || estimate.checks < 0 || !decimal(estimate.check_price, true)))) {
      throw new Error('Invalid call check price');
    }
    return estimate;
  };
  const terms = (estimate, fee) => {
    inspect(estimate);
    if (!decimal(fee, true)) throw new Error('Invalid call fee');
    const checks = estimate.checks || 0;
    const priced = checks > 0 ? '\nchecks: ' + checks + ' x ' + estimate.check_price + ' OU' : '';
    const warning = BigInt(fee) < BigInt(estimate.ou_needed)
      ? '\nWARNING: selected ' + fee + ' OU is below ou_needed ' + estimate.ou_needed + ' OU.' : '';
    return '\nwork: ' + estimate.work + priced + '\nou_needed: ' + estimate.ou_needed + ' OU' + warning;
  };
  const withDefault = (input, estimate, previous = '') => {
    inspect(estimate);
    const current = input.value.trim();
    const priorDefault = typeof input.getAttribute === 'function'
      ? input.getAttribute('data-prev-default') : '1000';
    if (!current || current === previous || (priorDefault && current === priorDefault)) {
      input.value = estimate.ou_needed;
    }
    return input.value.trim();
  };
  const attach = (body, estimate) => {
    inspect(estimate);
    return {...body, estimate_parent_root: estimate.parent_root,
      estimate_ou_needed: estimate.ou_needed};
  };
  return Object.freeze({inspect, terms, withDefault, attach});
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = CallEstimate;
}