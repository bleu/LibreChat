const fs = require('node:fs');
const path = require('node:path');

const directory = path.join('/tmp', 'librechat-e2e-approval-audit');

module.exports = function recordApprovalInvocation(value) {
  fs.mkdirSync(directory, { recursive: true });
  const filename = Buffer.from(value).toString('base64url');
  fs.appendFileSync(path.join(directory, filename), `${value}\n`);
};
