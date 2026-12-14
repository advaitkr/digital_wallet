
import { test } from "node:test";

import assert from "node:assert/strict";

import request from "supertest";

import {
    mkdtempSync,
    rmSync,
    existsSync
} from "node:fs";

import { tmpdir } from "node:os";

import { join } from "node:path";

import { createDatabase } from "../src/database/database.js";

import { createApp } from "../src/app.js";


// ========================================
// PERSISTENCE TEST
// ========================================

test("Wallet data survives database restart", async (t) => {

    // 1. Create temporary directory

    const directory = mkdtempSync(
        join(tmpdir(), "wallet-test-")
    );

    // 2. Create database file path

    const databasePath = join(
        directory,
        "wallet.db"
    );

    let db = null;

    // 3. Register cleanup

    t.after(() => {

        try {

            if (db !== null) {

                db.close();
            }

        } finally {

            rmSync(directory, {
                recursive: true,
                force: true
            });
        }
    });


    // ========================================
    // APPLICATION INSTANCE 1
    // ========================================

    db = createDatabase(databasePath);

    const app1 = createApp(db);

    const api1 = request(app1);


    // 4. Create Account A

    const accountAResponse = await api1
        .post("/accounts")
        .expect(201);

    const accountA = accountAResponse.body.id;


    // 5. Create Account B

    const accountBResponse = await api1
        .post("/accounts")
        .expect(201);

    const accountB = accountBResponse.body.id;


    // 6. Deposit into Account A

    await api1
        .post(`/accounts/${accountA}/deposit`)
        .send({
            amount: 10000
        })
        .expect(200);


    // 7. Deposit into Account B

    await api1
        .post(`/accounts/${accountB}/deposit`)
        .send({
            amount: 5000
        })
        .expect(200);


    // 8. Transfer money

    const transferResponse = await api1
        .post("/transfers")
        .send({
            fromAccountId: accountA,
            toAccountId: accountB,
            amount: 3000
        })
        .expect(200);

    const transactionId =
        transferResponse.body.transactionId;

    assert.equal(
        transferResponse.body.fromBalance,
        7000
    );

    assert.equal(
        transferResponse.body.toBalance,
        8000
    );


    // 9. Refuse an invalid transfer

    const refusedResponse = await api1
        .post("/transfers")
        .send({
            fromAccountId: accountA,
            toAccountId: accountB,
            amount: 20000
        })
        .expect(409);

    assert.equal(
        refusedResponse.body.error.code,
        "INSUFFICIENT_FUNDS"
    );


    // ========================================
    // SIMULATE APPLICATION SHUTDOWN
    // ========================================

    db.close();

    db = null;

    assert.ok(
        existsSync(databasePath),
        "Database file must exist after closing"
    );


    // ========================================
    // APPLICATION INSTANCE 2
    // ========================================

    db = createDatabase(databasePath);

    const app2 = createApp(db);

    const api2 = request(app2);


    // 10. Read Account A balance

    const balanceAResponse = await api2
        .get(`/accounts/${accountA}/balance`)
        .expect(200);


    // 11. Read Account B balance

    const balanceBResponse = await api2
        .get(`/accounts/${accountB}/balance`)
        .expect(200);


    const balanceA = balanceAResponse.body.balance;

    const balanceB = balanceBResponse.body.balance;


    // 12. Verify persisted balances

    assert.equal(balanceA, 7000);

    assert.equal(balanceB, 8000);


    // 13. Verify money conservation

    assert.equal(
        balanceA + balanceB,
        15000
    );


    // 14. Verify persisted transaction history

    const transaction = db.prepare(`
        SELECT *
        FROM transactions
        WHERE id = ?
    `).get(transactionId);

    assert.ok(transaction);

    assert.equal(
        transaction.type,
        "TRANSFER"
    );

    assert.equal(
        transaction.from_account_id,
        accountA
    );

    assert.equal(
        transaction.to_account_id,
        accountB
    );

    assert.equal(
        transaction.amount,
        3000
    );


    // 15. Verify transaction count

    const result = db.prepare(`
        SELECT COUNT(*) AS count
        FROM transactions
    `).get();

    assert.equal(result.count, 3);


    // 16. Verify application still accepts writes

    await api2
        .post(`/accounts/${accountA}/deposit`)
        .send({
            amount: 1000
        })
        .expect(200);

    const finalResponse = await api2
        .get(`/accounts/${accountA}/balance`)
        .expect(200);

    assert.equal(
        finalResponse.body.balance,
        8000
    );
});
