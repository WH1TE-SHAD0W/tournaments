import { Hono } from 'hono';
import { auth } from './auth.js';

const app = new Hono();

/**
 * Mount Better Auth handler under /api/auth/*
 */
app.all('/*', (c) => {
  return auth.handler(c.req.raw);
});

export { app as authRoutes };
