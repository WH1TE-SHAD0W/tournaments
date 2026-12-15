import admin from './admin.json';
import common from './common.json';
import controlRoom from './control-room.json';
import dashboard from './dashboard.json';
import divisions from './divisions.json';
import errors from './errors.json';
import player from './player.json';
import playoffs from './playoffs.json';
import referee from './referee.json';
import registration from './registration.json';
import tv from './tv.json';

/** Slovak (`sk`) translation resources grouped by feature namespace. */
export const skResources = {
  common,
  errors,
  registration,
  player,
  referee,
  admin,
  divisions,
  'control-room': controlRoom,
  playoffs,
  dashboard,
  tv,
} as const;
