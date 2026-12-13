import { Injectable, type OnApplicationShutdown } from "@nestjs/common";
import { Pool, type PoolClient } from "pg";
@Injectable()
export class Database extends Pool implements OnApplicationShutdown {
  constructor() {
    if (!process.env.DATABASE_URL)
      throw Error("Missing database configuration");
    super({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 5000,
      statement_timeout: 10000,
      max: 10,
    });
  }
  async transaction<T>(run: (tx: PoolClient) => Promise<T>) {
    const tx = await this.connect();
    try {
      await tx.query("BEGIN");
      const result = await run(tx);
      await tx.query("COMMIT");
      return result;
    } catch (e) {
      await tx.query("ROLLBACK");
      throw e;
    } finally {
      tx.release();
    }
  }
  async onApplicationShutdown() {
    await this.end();
  }
}
