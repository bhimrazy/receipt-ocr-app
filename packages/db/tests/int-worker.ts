import { inject } from "vitest";

// Runs before each test file's imports, so nothing connects to the database it replaces.
const url = inject("workerDatabaseUrls")[Number(process.env.VITEST_POOL_ID) - 1];
if (!url) throw new Error(`no database for Vitest worker ${process.env.VITEST_POOL_ID}`);
process.env.DATABASE_URL = url;
process.env.DIRECT_URL = url;
