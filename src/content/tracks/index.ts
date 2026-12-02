import lombokCoastalGp from './lombok_coastal_gp.json';
import sudirmanMidnightLoop from './sudirman_midnight_loop.json';
import bromoCalderaCross from './bromo_caldera_cross.json';
import kelokSembilanTouge from './kelok_sembilan_touge.json';
import eifelGreenHellSprint from './eifel_green_hell_sprint.json';

import type { ITrackSplineSchema } from '../../core/types';

/**
 * MODULUS v2 Phase 1 Pilot Maps (1★–5★).
 * All 11 legacy v1 tracks (including STAGED_TRACKS) are permanently removed.
 */
export const PILOT_TRACKS: ITrackSplineSchema[] = [
  lombokCoastalGp as unknown as ITrackSplineSchema,
  sudirmanMidnightLoop as unknown as ITrackSplineSchema,
  bromoCalderaCross as unknown as ITrackSplineSchema,
  kelokSembilanTouge as unknown as ITrackSplineSchema,
  eifelGreenHellSprint as unknown as ITrackSplineSchema,
];

export const PILOT_TRACKS_BY_ID = new Map<string, ITrackSplineSchema>(
  PILOT_TRACKS.map((track) => [track.id, track])
);
