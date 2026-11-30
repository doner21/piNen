import { fileURLToPath } from 'node:url';
import { checkExplicitNode } from '../../agent/extensions/tests/test-selector-pi-child-launch-selection.test.mjs';
await checkExplicitNode(fileURLToPath(new URL('../src/child-launch.ts', import.meta.url)));
