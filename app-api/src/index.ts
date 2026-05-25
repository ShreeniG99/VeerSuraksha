import express from 'express';
import authRouter from './auth/auth.routes';

export const app = express();
app.use(express.json());

app.get('/v1/health', (_req, res) => res.json({ status: 'ok' }));
app.use('/v1/auth', authRouter);

// Only start listening when this file is the direct entry point.
// Exporting `app` allows supertest integration tests without binding a port.
if (require.main === module) {
  const PORT = parseInt(process.env.PORT ?? '3000', 10);
  app.listen(PORT, () => console.log(`app-api listening on ${PORT}`));
}
