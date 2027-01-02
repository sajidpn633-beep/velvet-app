const wrap = require('./_lib/adapter');
const fn = require('./_lib/chat');
module.exports = wrap(fn.handler);
