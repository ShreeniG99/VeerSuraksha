import express from 'express';

const app = express();
app.use(express.json());

app.get('/v1/health', (_req, res) => res.json({ status: 'ok' }));

const PORT = parseInt(process.env.PORT ?? '3000', 10);
app.listen(PORT, () => console.log(`app-api listening on ${PORT}`));
