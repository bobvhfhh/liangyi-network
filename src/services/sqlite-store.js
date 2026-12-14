import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

import { SecretBox } from "./secret-box.js";
import { hasCloudflareCredentials, normalizeCloudflareCredentials } from "./cloudflare-credentials.js";
import { encryptionKeyRecoveryMessage } from "./persistent-secret-service.js";

const encryptedColumns = {
  panel_user: ["totp_secret"],
  cloudflare_accounts: ["global_api_key", "api_token"],
  domain_provider_accounts: ["api_key", "api_secret"],
};

function* encryptedValues(database) {
  for (const [table, candidates] of Object.entries(encryptedColumns)) {
    const columns = database.prepare(`PRAGMA table_info(${table})`).all();

    for (const column of candidates) {
      if (!columns.some((entry) => entry.name === column)) {
        continue;
      }

      const rows = database.prepare(
        `SELECT ${column} AS value FROM ${table} WHERE substr(${column}, 1, 7) = 'enc:v1:'`
      );

      for (const row of rows.iterate()) {
        yield row.value;
      }
    }
  }
}

function nowIso() {
  return new Date().toISOString();
}

function normalizeString(value) {
  return String(value || "").trim();
}

function rowToPanelUser(row, secretBox) {
  if (!row) {
    return null;
  }

  return {
    createdAt: row.created_at,
    id: row.id,
    passwordHash: row.password_hash,
    passwordSalt: row.password_salt,
    totpSecret: secretBox.decrypt(row.totp_secret),
    lastTotpCounter: row.last_totp_counter === null || row.last_totp_counter === undefined
      ? null
      : Number(row.last_totp_counter),
    updatedAt: row.updated_at,
    username: row.username,
  };
}

function rowToCloudflareAccount(row, secretBox) {
  if (!row) {
    return null;
  }

  return {
    apiToken: row.api_token ? secretBox.decrypt(row.api_token) : "",
    authType: row.auth_type || "global_api_key",
    createdAt: row.created_at,
    email: row.email || "",
    globalApiKey: row.global_api_key ? secretBox.decrypt(row.global_api_key) : "",
    id: row.id,
    name: row.name || row.email,
    source: "sqlite",
    updatedAt: row.updated_at,
  };
}

export class SqliteStore {
  static hasEncryptedData(databasePath) {
    if (!existsSync(databasePath)) {
      return false;
    }

    const database = new DatabaseSync(databasePath, { readOnly: true });

    try {
      for (const value of encryptedValues(database)) {
        return true;
      }

      return false;
    } finally {
      database.close();
    }
  }

  constructor({ databasePath, secretKey = "" }) {
    this.databasePath = databasePath;
    this.secretBox = new SecretBox({
      keyMaterial: secretKey || `sqlite-store:${databasePath}`,
    });
    mkdirSync(dirname(databasePath), { recursive: true });
    this.database = new DatabaseSync(databasePath);

    try {
      this.validateEncryptionKey();
      this.database.exec("PRAGMA journal_mode = WAL");
      this.database.exec("PRAGMA foreign_keys = ON");
      this.migrate();
    } catch (error) {
      this.database.close();
      throw error;
    }
  }

  validateEncryptionKey() {
    for (const value of encryptedValues(this.database)) {
      try {
        this.secretBox.decrypt(value);
      } catch {
        throw new Error(encryptionKeyRecoveryMessage);
      }
    }
  }

  migrate() {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS domain_provider_accounts (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL CHECK (provider IN ('dnshe', 'gname', 'digitalplat')),
        name TEXT NOT NULL,
        api_key TEXT NOT NULL,
        api_secret TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS imported_provider_domains (
        account_id TEXT NOT NULL REFERENCES domain_provider_accounts(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        expires_at TEXT,
        name_servers TEXT NOT NULL,
        PRIMARY KEY (account_id, name)
      );
      CREATE TABLE IF NOT EXISTS panel_user (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        totp_secret TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cloudflare_accounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT UNIQUE,
        global_api_key TEXT NOT NULL,
        auth_type TEXT NOT NULL DEFAULT 'global_api_key' CHECK (auth_type IN ('global_api_key', 'api_token')),
        api_token TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    const panelUserColumns = this.database.prepare("PRAGMA table_info(panel_user)").all();

    if (!panelUserColumns.some((column) => column.name === "last_totp_counter")) {
      this.runSetupTransaction(() => {
        const currentColumns = this.database.prepare("PRAGMA table_info(panel_user)").all();

        if (!currentColumns.some((column) => column.name === "last_totp_counter")) {
          this.database.exec("ALTER TABLE panel_user ADD COLUMN last_totp_counter INTEGER");
          const minimumAcceptedCounter = Math.floor(Date.now() / 30_000) + 1;
          this.database
            .prepare("UPDATE panel_user SET last_totp_counter = ? WHERE last_totp_counter IS NULL")
            .run(minimumAcceptedCounter);
        }
      });
    }

    const accountColumns = this.database.prepare("PRAGMA table_info(cloudflare_accounts)").all();

    if (!accountColumns.some((column) => column.name === "auth_type")) {
      this.runSetupTransaction(() => {
        this.database.exec(`
          CREATE TABLE cloudflare_accounts_v2 (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            email TEXT UNIQUE,
            global_api_key TEXT NOT NULL,
            auth_type TEXT NOT NULL DEFAULT 'global_api_key' CHECK (auth_type IN ('global_api_key', 'api_token')),
            api_token TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          INSERT INTO cloudflare_accounts_v2 (
            id, name, email, global_api_key, auth_type, api_token, created_at, updated_at
          ) SELECT id, name, email, global_api_key, 'global_api_key', NULL, created_at, updated_at
            FROM cloudflare_accounts ORDER BY rowid;
          DROP TABLE cloudflare_accounts;
          ALTER TABLE cloudflare_accounts_v2 RENAME TO cloudflare_accounts;
        `);
      });
    }
  }

  hasPanelUser() {
    const row = this.database.prepare("SELECT 1 AS exists_flag FROM panel_user WHERE id = 1").get();
    return Boolean(row?.exists_flag);
  }

  getPanelUser() {
    const row = this.database.prepare("SELECT * FROM panel_user WHERE id = 1").get();
    return rowToPanelUser(row, this.secretBox);
  }

  createPanelUser({ lastTotpCounter, passwordHash, passwordSalt, totpSecret, username }) {
    const createdAt = nowIso();

    this.database
      .prepare(
        `INSERT INTO panel_user (
          id,
          username,
          password_hash,
          password_salt,
          totp_secret,
          last_totp_counter,
          created_at,
          updated_at
        ) VALUES (1, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        normalizeString(username),
        passwordHash,
        passwordSalt,
        this.secretBox.encrypt(normalizeString(totpSecret)),
        lastTotpCounter ?? null,
        createdAt,
        createdAt
      );

    return this.getPanelUser();
  }

  consumePanelTotpCounter(counter) {
    if (!Number.isSafeInteger(counter) || counter < 0) {
      return false;
    }

    const result = this.database
      .prepare(
        `UPDATE panel_user
         SET last_totp_counter = ?, updated_at = ?
         WHERE id = 1
           AND (last_totp_counter IS NULL OR last_totp_counter < ?)`
      )
      .run(counter, nowIso(), counter);

    return result.changes === 1;
  }

  hasCloudflareAccounts() {
    const row = this.database
      .prepare("SELECT 1 AS exists_flag FROM cloudflare_accounts LIMIT 1")
      .get();
    return Boolean(row?.exists_flag);
  }

  hasCloudflareAccountEmail(email = "") {
    const normalizedEmail = normalizeString(email).toLowerCase();

    if (!normalizedEmail) {
      return false;
    }

    const row = this.database
      .prepare(
        `SELECT 1 AS exists_flag
         FROM cloudflare_accounts
         WHERE lower(email) = ?
         LIMIT 1`
      )
      .get(normalizedEmail);

    return Boolean(row?.exists_flag);
  }

  listCloudflareAccounts() {
    return this.database
      .prepare(
        `SELECT *
         FROM cloudflare_accounts
         ORDER BY rowid ASC`
      )
      .all()
      .map((row) => rowToCloudflareAccount(row, this.secretBox));
  }

  getCloudflareAccount(accountId = "") {
    const normalizedId = normalizeString(accountId);

    if (normalizedId) {
      return rowToCloudflareAccount(
        this.database.prepare("SELECT * FROM cloudflare_accounts WHERE id = ?").get(normalizedId),
        this.secretBox
      );
    }

    return rowToCloudflareAccount(
      this.database
        .prepare(
          `SELECT *
           FROM cloudflare_accounts
           ORDER BY rowid ASC
          LIMIT 1`
        )
        .get(),
      this.secretBox
    );
  }

  createCloudflareAccount({ apiToken = "", authType, email = "", globalApiKey = "", name = "" }) {
    const credentials = normalizeCloudflareCredentials({ apiToken, authType, email, globalApiKey });

    if (!hasCloudflareCredentials(credentials)) {
      throw new Error("Cloudflare 凭据类型或内容无效。");
    }

    const createdAt = nowIso();
    const isToken = credentials.authType === "api_token";
    const normalizedEmail = isToken ? null : credentials.email.toLowerCase();
    const normalizedName = normalizeString(name) || normalizedEmail || "Cloudflare API Token";
    const id = `cf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

    this.database
      .prepare(
        `INSERT INTO cloudflare_accounts (
          id,
          name,
          email,
          global_api_key,
          auth_type,
          api_token,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        normalizedName,
        normalizedEmail,
        isToken ? "" : this.secretBox.encrypt(credentials.globalApiKey),
        credentials.authType,
        isToken ? this.secretBox.encrypt(credentials.apiToken) : null,
        createdAt,
        createdAt
      );

    return this.getCloudflareAccount(id);
  }

  createCloudflareAccounts(accounts = []) {
    const created = [];

    for (const account of accounts) {
      created.push(this.createCloudflareAccount(account));
    }

    return created;
  }

  runSetupTransaction(callback) {
    this.database.exec("BEGIN IMMEDIATE");

    try {
      const result = callback();
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  listDomainProviderAccounts() {
    return this.database.prepare("SELECT id, provider, name, (api_key != '') AS hasApiKey FROM domain_provider_accounts ORDER BY rowid").all();
  }

  getDomainProviderAccount(id) {
    const row = this.database.prepare("SELECT * FROM domain_provider_accounts WHERE id = ?").get(id);
    return row ? { id: row.id, provider: row.provider, name: row.name, apiKey: this.secretBox.decrypt(row.api_key), apiSecret: this.secretBox.decrypt(row.api_secret) } : null;
  }

  createDomainProviderAccount({ provider, name, apiKey, apiSecret }) {
    const id = `dp_${randomUUID()}`;
    this.database.prepare("INSERT INTO domain_provider_accounts (id,provider,name,api_key,api_secret,created_at) VALUES (?,?,?,?,?,?)")
      .run(id, provider, name, apiKey ? this.secretBox.encrypt(apiKey) : "", apiSecret ? this.secretBox.encrypt(apiSecret) : "", nowIso());
    return { id, provider, name, hasApiKey: Boolean(apiKey) };
  }

  deleteDomainProviderAccount(id) {
    return this.database.prepare("DELETE FROM domain_provider_accounts WHERE id = ?").run(id).changes > 0;
  }

  listImportedProviderDomains(accountId) {
    return this.database.prepare("SELECT * FROM imported_provider_domains WHERE account_id = ? ORDER BY name").all(accountId)
      .map((row) => ({ id: row.name, name: row.name, expiresAt: row.expires_at, nameServers: JSON.parse(row.name_servers) }));
  }

  importProviderDomain(accountId, { name, expiresAt, nameServers }) {
    this.database.prepare(`INSERT INTO imported_provider_domains (account_id,name,expires_at,name_servers) VALUES (?,?,?,?)
      ON CONFLICT(account_id,name) DO UPDATE SET expires_at=excluded.expires_at, name_servers=excluded.name_servers`)
      .run(accountId, name, expiresAt, JSON.stringify(nameServers));
  }

  removeImportedProviderDomain(accountId, domain) {
    return this.database.prepare("DELETE FROM imported_provider_domains WHERE account_id = ? AND name = ?").run(accountId, domain).changes === 1;
  }

  close() {
    this.database.close();
  }
}
