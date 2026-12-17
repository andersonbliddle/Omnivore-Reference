const { spawnSync } = require('node:child_process');
const path = require('node:path');

const IMAGE = '192.168.1.67:5000/omnivore-reference';

function parseTag(arg) {
  if (typeof arg === 'string' && /^v\d+\.\d+(\.\d+)?$/.test(arg)) return arg;
  throw new Error('use a version tag like v2.1 or v2.1.1 (never latest)');
}

function publishCommands(tag) {
  return [
    ['docker', ['build', '--provenance=false', '-t', IMAGE + ':' + tag, '.']],
    ['docker', ['push', IMAGE + ':' + tag]],
  ];
}

module.exports = { parseTag, publishCommands, IMAGE };

if (require.main === module) {
  let tag;
  try {
    tag = parseTag(process.argv[2]);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  for (const [cmd, args] of publishCommands(tag)) {
    const res = spawnSync(cmd, args, { stdio: 'inherit', cwd: path.join(__dirname, '..') });
    if (res.status !== 0) process.exit(res.status === null ? 1 : res.status);
  }
  console.log(`Pushed ${IMAGE}:${tag} — update the Unraid template Repository tag`);
}
