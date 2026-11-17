import express from 'express';
import path from 'node:path';

const PORT = Number(process.env.PORT ?? 8080);

const app = express();
app.use(express.static(path.join(__dirname, '..', 'public')));

app.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`Internxt Sync UI listening on port ${PORT}`);
});
