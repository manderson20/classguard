// Answers every A question with the same address. See run.sh.
const server = require('dgram').createSocket('udp4');
server.on('message', (question, from) => {
  let end = 12;
  while (question[end]) end += question[end] + 1;
  const isA = question.readUInt16BE(end + 1) === 1;
  const header = Buffer.from(question.subarray(0, 12));
  header.writeUInt16BE(0x8180, 2);
  header.writeUInt16BE(1, 4);
  header.writeUInt16BE(isA ? 1 : 0, 6);
  header.writeUInt32BE(0, 8);
  const answer = Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 198, 51, 100, 7]);
  server.send(Buffer.concat([header, question.subarray(12, end + 5), ...(isA ? [answer] : [])]), from.port, from.address);
});
server.bind(53);
