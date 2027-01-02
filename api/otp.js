const wrap = require('./_lib/adapter');
const fn = require('./_lib/otp');
module.exports = wrap(fn.handler);
