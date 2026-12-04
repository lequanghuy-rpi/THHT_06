require('dotenv').config();
const app = require('./src/app');

const PORT = Number(process.env.PORT) || 3001;

app.listen(PORT, () => {
  console.log(`[LMS] Server đang chạy tại http://localhost:${PORT}`);
});
