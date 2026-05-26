import http from 'http';
import express from 'express';
import authRouter   from './auth/auth.routes';
import flagsRouter  from './flags/flags.routes';
import crisisRouter from './crisis/crisis.routes';
import { initWss }  from './ws/broadcast';

export const app = express();
app.use(express.json());

app.get('/', (_req, res) =>
  res.json({
    service: 'VeerSuraksha app-api',
    version: '0.1.0',
    endpoints: ['/v1/health', '/v1/auth', '/v1/flags', '/v1/crisis'],
    docs: 'See /v1/health for liveness probe',
  }),
);
app.get('/v1/health', (_req, res) => res.json({ status: 'ok' }));
app.use('/v1/auth',   authRouter);
app.use('/v1/flags',  flagsRouter);
app.use('/v1/crisis', crisisRouter);

// Only start listening when this file is the direct entry point.
// Exporting `app` allows supertest integration tests without binding a port.
if (require.main === module) {
  const PORT   = parseInt(process.env['PORT'] ?? '3000', 10);
  const server = http.createServer(app);
  initWss(server);
  server.listen(PORT, () => console.log(`app-api listening on ${PORT}`));
}
