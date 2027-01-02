const wrap = require('./_lib/adapter');
const fn = require('./_lib/notify');
module.exports = wrap(fn.handler);
