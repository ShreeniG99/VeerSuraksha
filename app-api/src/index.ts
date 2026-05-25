import express from 'express';

const app = express();
app.use(express.json());

app.get('/v1/health', (_req, res) => res.json({ status: 'ok' }));

app.listen(3000, () => console.log('app-api listening on 3000'));
