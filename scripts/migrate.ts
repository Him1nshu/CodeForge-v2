import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createPool } from "../src/db/pool";

async function main() {
  const pool = createPool();
  try {
    for (const file of (await readdir(join(process.cwd(), "src/db/migrations"))).filter((name) => name.endsWith(".sql")).sort()) {
      await pool.query(await readFile(join(process.cwd(), "src/db/migrations", file), "utf8"));
      console.log(`applied ${file}`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
