/** What other modules may use of the register checks (docs/architecture.md): the rest of this module is its own business. */
export { queueNewPlayers, removeDetection, removeTournamentDetections, requeueRenamedPlayer } from './queue.js';
export { refreshLicences } from './result.js';
export { detectionMarks } from './view.js';
