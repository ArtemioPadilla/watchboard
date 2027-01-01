/**
 * The two formats as Remotion compositions. A render passes the plan the CLI
 * built as input props (cli.ts render → --props=plan.json); the duration is
 * computed from that plan's narration, so the picture, the voice and the
 * reported length come from one timeline (timing.ts). The fixtures are real
 * plans with the map crops, photos and audio left out, for Studio.
 */
import React from 'react';
import {Composition, type CalculateMetadataFunction} from 'remotion';
import {Brief} from './Brief';
import {DeepDive} from './DeepDive';
import {LayoutProbe} from './LayoutProbe';
import {Recap} from './Recap';
import {RecapPlanSchema, recapSegments, recapTimeline, type RecapPlan} from './recap';
import {H, W} from './theme';
import {FPS, briefTimeline, deepTimeline, estimateSegment, framesOf} from './timing';
import {BriefPlanSchema, DeepPlanSchema, type BriefPlan, type DeepPlan} from './types';
import briefFixture from './fixtures/brief.json';
import deepFixture from './fixtures/deepdive.json';
import recapFixture from './fixtures/recap.json';

const briefMeta: CalculateMetadataFunction<BriefPlan> = ({props}) => {
  const plan = BriefPlanSchema.parse(props);
  const segs = plan.segments ?? [...plan.stories.map((s) => estimateSegment(s.say)), estimateSegment(plan.outro.say)];
  return {durationInFrames: framesOf(briefTimeline(segs).total), props: plan};
};

const deepMeta: CalculateMetadataFunction<DeepPlan> = ({props}) => {
  const plan = DeepPlanSchema.parse(props);
  const segs = plan.segments ?? plan.scenes.map((s) => estimateSegment(s.say));
  return {durationInFrames: framesOf(deepTimeline(segs).total), props: plan};
};

const recapMeta: CalculateMetadataFunction<RecapPlan> = ({props}) => {
  const plan = RecapPlanSchema.parse(props);
  return {durationInFrames: framesOf(recapTimeline(recapSegments(plan)).total), props: plan};
};

// The same pictures, measured (cli.ts check).
const BriefProbe: React.FC<BriefPlan> = (p) => <LayoutProbe><Brief {...p} /></LayoutProbe>;
const DeepDiveProbe: React.FC<DeepPlan> = (p) => <LayoutProbe><DeepDive {...p} /></LayoutProbe>;
const RecapProbe: React.FC<RecapPlan> = (p) => <LayoutProbe><Recap {...p} /></LayoutProbe>;

export const FormatsRoot: React.FC = () => (
  <>
    <Composition id="Brief" component={Brief} defaultProps={BriefPlanSchema.parse(briefFixture)} calculateMetadata={briefMeta} durationInFrames={FPS * 30} fps={FPS} width={W} height={H} />
    <Composition id="DeepDive" component={DeepDive} defaultProps={DeepPlanSchema.parse(deepFixture)} calculateMetadata={deepMeta} durationInFrames={FPS * 70} fps={FPS} width={W} height={H} />
    <Composition id="Recap" component={Recap} defaultProps={RecapPlanSchema.parse(recapFixture)} calculateMetadata={recapMeta} durationInFrames={FPS * 80} fps={FPS} width={W} height={H} />
    <Composition id="BriefProbe" component={BriefProbe} defaultProps={BriefPlanSchema.parse(briefFixture)} calculateMetadata={briefMeta} durationInFrames={FPS * 30} fps={FPS} width={W} height={H} />
    <Composition id="DeepDiveProbe" component={DeepDiveProbe} defaultProps={DeepPlanSchema.parse(deepFixture)} calculateMetadata={deepMeta} durationInFrames={FPS * 70} fps={FPS} width={W} height={H} />
    <Composition id="RecapProbe" component={RecapProbe} defaultProps={RecapPlanSchema.parse(recapFixture)} calculateMetadata={recapMeta} durationInFrames={FPS * 80} fps={FPS} width={W} height={H} />
  </>
);
