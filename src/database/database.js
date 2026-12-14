
import { DatabaseSync } from "node:sqlite";

export function createDatabase(filename = "wallet.db") {

    const db = new DatabaseSync(filename);

    db.exec("PRAGMA foreign_keys = ON");

    db.exec("PRAGMA journal_mode = WAL");

    db.exec("PRAGMA busy_timeout = 5000");

    db.exec(`

        CREATE TABLE IF NOT EXISTS accounts (

            id TEXT PRIMARY KEY,

            balance INTEGER NOT NULL DEFAULT 0
                CHECK (
                    balance >= 0
                    AND balance <= 9007199254740991
                ),

            created_at TEXT NOT NULL
                DEFAULT CURRENT_TIMESTAMP

        ) STRICT;


        CREATE TABLE IF NOT EXISTS transactions (

            id TEXT PRIMARY KEY,

            type TEXT NOT NULL
                CHECK (type IN ('DEPOSIT', 'TRANSFER')),

            from_account_id TEXT
                REFERENCES accounts(id),

            to_account_id TEXT NOT NULL
                REFERENCES accounts(id),

            amount INTEGER NOT NULL
                CHECK (
                    amount > 0
                    AND amount <= 9007199254740991
                ),

            created_at TEXT NOT NULL
                DEFAULT CURRENT_TIMESTAMP

        ) STRICT;


        CREATE TABLE IF NOT EXISTS idempotency_keys (

            key TEXT PRIMARY KEY NOT NULL,

            fingerprint TEXT NOT NULL,

            response TEXT NOT NULL,

            created_at TEXT NOT NULL
                DEFAULT CURRENT_TIMESTAMP

        ) STRICT;

    `);

    return db;
}
