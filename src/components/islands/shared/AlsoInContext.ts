/**
 * The dashboard payload's "Also in" index (lib/also-in.ts), handed from the
 * data loaders (2D map, globe, mobile shell) to the selection card without
 * threading a prop through every map component in between.
 */
import { createContext } from 'react';
import type { MapAlsoInIndex } from '../../../lib/also-in';

export const AlsoInContext = createContext<MapAlsoInIndex | undefined>(undefined);
