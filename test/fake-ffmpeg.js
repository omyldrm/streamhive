'use strict';
// Stand-in for ffmpeg used by the tests (via RESTREAM_FFMPEG_SCRIPT). It saves its arguments, copies everything it
// receives on stdin into each output file, prints ffmpeg-like progress lines, and fails every output whose name
// contains "tiktok" with the same message ffmpeg's tee muxer prints.
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
if (args[0] === '-version') {
  process.stdout.write('ffmpeg version fake-for-tests\n');
  process.exit(0);
}
const tee = args[args.length - 1];
const outputs = tee.split(/(?<!\\)\|/).map((o) => o.replace(/^\[[^\]]*\]/, '').replace(/\\(.)/g, '$1'));
fs.writeFileSync(path.join(path.dirname(outputs[0]), 'ffmpeg-args.json'), JSON.stringify(args));
const files = outputs.map((o) => fs.openSync(o, 'w'));
outputs.forEach((o, i) => {
  if (/tiktok/.test(o)) {
    setTimeout(() => process.stderr.write(`[tee @ 0000012345] Slave muxer #${i} failed: Input/output error, continuing with ${outputs.length - 1}/${outputs.length} slaves.\n`), 100);
  }
});
let frames = 0;
process.stdin.on('data', (d) => {
  files.forEach((f) => fs.writeSync(f, d));
  frames += 30;
  process.stderr.write(`frame=${String(frames).padStart(5)} fps= 30 q=23.0 size=    1024KiB time=00:00:01.00 bitrate=3000.0kbits/s speed=1x\r`);
});
process.stdin.on('end', () => {
  files.forEach((f) => fs.closeSync(f));
  process.exit(0);
});
