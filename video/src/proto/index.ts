// Prototype entry point, separate from the production Root so the daily
// render never bundles prototype data: npx remotion studio src/proto/index.ts
import {registerRoot} from 'remotion';
import {ProtoRoot} from './Root';

registerRoot(ProtoRoot);
