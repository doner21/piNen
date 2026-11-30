// Externally released host completion. No timer, polling or model capability.
import { connect } from 'node:net';
const socket = connect(process.env.ITEMS23_GATE);
await new Promise((resolve, reject) => { socket.once('error', reject); socket.once('connect', () => socket.write('host')); socket.once('data', () => { socket.end(); resolve(); }); });
