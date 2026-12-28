import accounts from './accounts.json' assert { type: 'json' };
import admin from './admin.json' assert { type: 'json' };
import audit from './audit.json' assert { type: 'json' };
import buffet from './buffet.json' assert { type: 'json' };
import common from './common.json' assert { type: 'json' };
import confirmation from './confirmation.json' assert { type: 'json' };
import controlRoom from './control-room.json' assert { type: 'json' };
import dashboard from './dashboard.json' assert { type: 'json' };
import detections from './detections.json' assert { type: 'json' };
import divisions from './divisions.json' assert { type: 'json' };
import groups from './groups.json' assert { type: 'json' };
import errors from './errors.json' assert { type: 'json' };
import exportsScreen from './exports-screen.json' assert { type: 'json' };
import player from './player.json' assert { type: 'json' };
import players from './players.json' assert { type: 'json' };
import playoffs from './playoffs.json' assert { type: 'json' };
import referee from './referee.json' assert { type: 'json' };
import registration from './registration.json' assert { type: 'json' };
import sponsors from './sponsors.json' assert { type: 'json' };
import start from './start.json' assert { type: 'json' };
import system from './system.json' assert { type: 'json' };
import tournaments from './tournaments.json' assert { type: 'json' };
import tv from './tv.json' assert { type: 'json' };

/** Slovak (`sk`) translation resources grouped by feature namespace. */
export const skResources = {
  common,
  errors,
  registration,
  confirmation,
  player,
  buffet,

  players,
  referee,
  admin,
  accounts,
  audit,
  detections,
  divisions,
  groups,
  'control-room': controlRoom,
  playoffs,
  dashboard,
  tv,
  sponsors,
  start,
  system,
  tournaments,
  'exports-screen': exportsScreen,
} as const;
