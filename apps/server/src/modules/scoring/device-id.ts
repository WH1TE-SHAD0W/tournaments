import { z } from 'zod';

/**
 * The referee device id: one format for every scoring endpoint (SCO-002 list header, tap and
 * lock bodies). It is compared with the lock on the server and never returned.
 */
export const DEVICE_ID_HEADER = 'x-device-id';
export const deviceIdSchema = z.string().trim().min(1).max(100);
