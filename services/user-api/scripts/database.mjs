import { readFileSync, readdirSync, existsSync, mkdtempSync } from "node:fs";
import { randomBytes, createHash } from "node:crypto";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { pathToFileURL } from "node:url";

const files = () =>
  readdirSync("database/migrations")
    .filter((n) => n.endsWith(".up.sql"))
    .sort();
export async function migrate(url) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(60712712)");
    await client.query(
      "CREATE TABLE IF NOT EXISTS schema_versions(name text PRIMARY KEY,digest text NOT NULL,applied_at timestamptz DEFAULT now())",
    );
    const applied = (
      await client.query(
        "SELECT name,digest FROM schema_versions ORDER BY name",
      )
    ).rows;
    const sqlFiles = files();
    if (applied.some((r, i) => sqlFiles[i] !== r.name))
      throw Error("Unexpected migration history");
    for (const [i, name] of sqlFiles.entries()) {
      const sql = readFileSync("database/migrations/" + name, "utf8");
      const digest = createHash("sha256").update(sql).digest("hex");
      if (applied[i]) {
        if (applied[i].digest !== digest)
          throw Error("Migration checksum mismatch: " + name);
        continue;
      }
      if (
        !i &&
        (await client.query("SELECT to_regclass('users') existing")).rows[0]
          .existing
      )
        throw Error(
          "Existing business schema requires reviewed baseline adoption",
        );
      await client.query(sql);
      await client.query(
        "INSERT INTO schema_versions(name,digest) VALUES ($1,$2)",
        [name, digest],
      );
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    await client.end();
  }
}

function freePort() {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer();
    server.unref();
    server.once("error", rejectPort);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const selected = typeof address === "object" && address ? address.port : 0;
      server.close((err) => (err ? rejectPort(err) : resolvePort(selected)));
    });
  });
}

export async function cluster({
  port,
  dir,
  password = randomBytes(24).toString("hex"),
} = {}) {
  const databaseDir = dir ? resolve(dir) : mkdtempSync(join(tmpdir(), "cdq-"));
  let selectedPort = port ?? (await freePort());
  const logs = [];
  const instance = new EmbeddedPostgres({
    databaseDir,
    port: selectedPort,
    user: "postgres",
    password,
    persistent: !!dir,
    initdbFlags: ["--no-locale", "-E", "UTF8"],
    postgresFlags: [
      "-c",
      "listen_addresses=127.0.0.1",
      "-c",
      "unix_socket_directories=",
    ],
    onLog: (line) => {
      logs.push(String(line));
      if (logs.length > 40) logs.shift();
    },
  });
  if (!existsSync(join(databaseDir, "PG_VERSION"))) await instance.initialise();
  const maxAttempts = port ? 1 : 4;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    logs.length = 0;
    instance.options.port = selectedPort;
    try {
      await instance.start();
      break;
    } catch (e) {
      const detail = logs.join("").trim();
      const retryable =
        !port &&
        attempt < maxAttempts &&
        /address already in use|could not bind|could not create any tcp\/ip sockets/i.test(
          detail,
        );
      if (retryable) {
        selectedPort = await freePort();
        continue;
      }
      throw e instanceof Error
        ? e
        : new Error(
            `Embedded PostgreSQL failed to start on port ${selectedPort}${detail ? ": " + detail : ""}`,
          );
    }
  }
  const url = `postgresql://postgres:${password}@127.0.0.1:${selectedPort}/postgres`;
  try {
    await migrate(url);
  } catch (e) {
    await instance.stop();
    throw e;
  }
  // pg-pool can resolve end() while its idle sockets are still disconnecting.
  async function stop() {
    const probe = new pg.Client({
      connectionString: url,
      connectionTimeoutMillis: 2000,
    });
    try {
      await probe.connect();
      const deadline = Date.now() + 2000;
      while (Date.now() < deadline) {
        const others = await probe.query(
          "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend' LIMIT 1",
        );
        if (!others.rowCount) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    } finally {
      try {
        await probe.end();
      } finally {
        await instance.stop();
      }
    }
  }
  return { url, stop };
}
async function rehearse() {
  const db = await cluster();
  const client = new pg.Client({ connectionString: db.url });
  try {
    await client.connect();
    await migrate(db.url);
    console.log((await client.query("SHOW server_version")).rows, files());
    await client.query("BEGIN");
    for (const file of files().reverse()) {
      await client.query(
        readFileSync(
          "database/migrations/" + file.replace(".up.", ".down."),
          "utf8",
        ),
      );
      await client.query("DELETE FROM schema_versions WHERE name=$1", [file]);
    }
    await client.query("COMMIT");
    await migrate(db.url);
    console.log("isolated up + repeat + down to empty + up passed");
  } finally {
    await client.end();
    await db.stop();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await rehearse();
