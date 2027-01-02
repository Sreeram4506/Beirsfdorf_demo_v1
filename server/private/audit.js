// One line of JSON per action, for the company's log system. It records who did
// what to which file, never questions, answers, file names or text.
export function createAudit(write = (line) => process.stdout.write(line)) {
  return ({ user, action, documents, count }) => write(`${JSON.stringify({ log: 'audit', time: new Date().toISOString(), user, action, documents, count })}\n`);
}
