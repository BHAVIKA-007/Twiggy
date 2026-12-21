import 'dotenv/config';
import app from './app.js';
import { connectDB } from './db.js';

const port = process.env.PORT || 3000;

await connectDB();

app.listen(port, () => {
  console.log(`Twiggy Genie listening on port ${port}`);
});
