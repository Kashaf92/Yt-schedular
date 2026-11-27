require('dotenv').config();
const express = require('express');
const cookieParser = require('cookie-parser');
const path = require('path');
const routes = require('./src/routes');
const scheduler = require('./src/scheduler');

if (!process.env.APP_SECRET) console.warn('Warning: APP_SECRET is not set. Set it in .env before deploying.');

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use('/api', routes);
app.use(express.static(path.join(__dirname, 'public')));

app.use((err, req, res, next) => {
  console.error(err);
  const msg = err.code === 'LIMIT_FILE_SIZE' ? 'That file is too large.' : err.message || 'Something went wrong.';
  res.status(err.status || 500).json({ error: msg });
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Open http://localhost:${port}`);
  scheduler.start();
});
