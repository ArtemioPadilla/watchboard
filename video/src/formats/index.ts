// Entry point of the brief and deep-dive formats, separate from the legacy
// daily brief (src/Root.tsx): npx remotion studio src/formats/index.ts
import {registerRoot} from 'remotion';
import {FormatsRoot} from './Root';

registerRoot(FormatsRoot);
