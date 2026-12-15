import React from 'react';
import {Composition} from 'remotion';
import {DeepDive, DEEP_DIVE_SECONDS} from './DeepDive';
import {Brief, BRIEF_SECONDS} from './Brief';
import {FPS, H, W} from './theme';

export const ProtoRoot: React.FC = () => (
  <>
    <Composition id="ProtoDeepDive" component={DeepDive} durationInFrames={Math.ceil(DEEP_DIVE_SECONDS * FPS)} fps={FPS} width={W} height={H} />
    <Composition id="ProtoBrief" component={Brief} durationInFrames={Math.ceil(BRIEF_SECONDS * FPS)} fps={FPS} width={W} height={H} />
  </>
);
