import "dotenv/config";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Where the fixture workbook is written for the test run. */
export const FIXTURE_PATH = join(tmpdir(), "insightbi-test-fixture.xlsx");

/** The test database URL; refuses anything whose name does not end in "_test" (it is wiped). */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL must be set (see .env.example)");
  const database = new URL(url).pathname.slice(1);
  if (!database.endsWith("_test")) {
    throw new Error(`Refusing to run tests against "${database}": name must end in "_test"`);
  }
  return url;
}
