const readline = require('readline');
const { hashPassword } = require('./auth');

const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
let answered = false;
rl.question('Password: ', async (answer) => {
  answered = true;
  rl.close();
  if (!answer) {
    console.error('Password must not be empty');
    process.exit(1);
  }
  console.log(await hashPassword(answer));
});
rl.on('close', () => {
  if (!answered) {
    console.error('Password must not be empty');
    process.exit(1);
  }
});
