const wrap = require('./_lib/adapter');
const fn = require('./_lib/vault');
module.exports = wrap(fn.handler);
