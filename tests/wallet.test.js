

import { test } from "node:test";

import assert from "node:assert/strict";

import request from "supertest";

import { createDatabase } from "../src/database/database.js";

import { createApp } from "../src/app.js";


// ========================================
// TEST SETUP
// ========================================

function setup(t) {

    const db = createDatabase(":memory:");

    t.after(() => {

        db.close();
    });

    const app = createApp(db);

    const api = request(app);

    return {
        db,
        api
    };
}


// ========================================
// HELPER FUNCTIONS
// ========================================

async function createAccount(api) {

    const response = await api
        .post("/accounts")
        .expect(201);

    return response.body.id;
}


async function deposit(api, accountId, amount) {

    const response = await api
        .post(`/accounts/${accountId}/deposit`)
        .send({ amount })
        .expect(200);

    return response.body;
}


async function getBalance(api, accountId) {

    const response = await api
        .get(`/accounts/${accountId}/balance`)
        .expect(200);

    return response.body.balance;
}


function countTransactions(db) {

    return db.prepare(`
        SELECT COUNT(*) AS count
        FROM transactions
    `).get().count;
}


// ========================================
// TEST 1: HEALTH CHECK
// ========================================

test("Health endpoint returns OK", async (t) => {

    const { api } = setup(t);

    const response = await api
        .get("/health")
        .expect(200);

    assert.equal(response.body.status, "ok");
});


// ========================================
// TEST 2: ACCOUNT CREATION
// ========================================

test("Create account with zero balance", async (t) => {

    const { api } = setup(t);

    const response = await api
        .post("/accounts")
        .expect(201);

    assert.ok(response.body.id);

    assert.equal(response.body.balance, 0);

    assert.equal(
        await getBalance(api, response.body.id),
        0
    );
});


// ========================================
// TEST 3: DEPOSIT AND READ BALANCE
// ========================================

test("Deposit money and read updated balance", async (t) => {

    const { api, db } = setup(t);

    const accountId = await createAccount(api);

    const result = await deposit(
        api,
        accountId,
        10000
    );

    assert.equal(result.balance, 10000);

    assert.ok(result.transactionId);

    assert.equal(
        await getBalance(api, accountId),
        10000
    );

    assert.equal(countTransactions(db), 1);
});


// ========================================
// TEST 4: SUCCESSFUL TRANSFER
// MANDATORY REQUIREMENT
// ========================================

test("Successful transfer preserves total money", async (t) => {

    const { api, db } = setup(t);

    const accountA = await createAccount(api);

    const accountB = await createAccount(api);

    await deposit(api, accountA, 10000);

    await deposit(api, accountB, 5000);

    const response = await api
        .post("/transfers")
        .send({
            fromAccountId: accountA,
            toAccountId: accountB,
            amount: 3000
        })
        .expect(200);

    assert.equal(response.body.fromBalance, 7000);

    assert.equal(response.body.toBalance, 8000);

    assert.ok(response.body.transactionId);

    const balanceA = await getBalance(api, accountA);

    const balanceB = await getBalance(api, accountB);

    assert.equal(balanceA, 7000);

    assert.equal(balanceB, 8000);

    assert.equal(balanceA + balanceB, 15000);

    assert.equal(countTransactions(db), 3);

    const transaction = db.prepare(`
        SELECT *
        FROM transactions
        WHERE id = ?
    `).get(response.body.transactionId);

    assert.equal(transaction.type, "TRANSFER");

    assert.equal(transaction.from_account_id, accountA);

    assert.equal(transaction.to_account_id, accountB);

    assert.equal(transaction.amount, 3000);
});


// ========================================
// TEST 5: REFUSED TRANSFER
// MANDATORY REQUIREMENT
// ========================================

test("Refused transfer leaves balances unchanged", async (t) => {

    const { api, db } = setup(t);

    const accountA = await createAccount(api);

    const accountB = await createAccount(api);

    await deposit(api, accountA, 10000);

    await deposit(api, accountB, 5000);

    const response = await api
        .post("/transfers")
        .send({
            fromAccountId: accountA,
            toAccountId: accountB,
            amount: 20000
        })
        .expect(409);

    assert.equal(
        response.body.error.code,
        "INSUFFICIENT_FUNDS"
    );

    assert.equal(
        await getBalance(api, accountA),
        10000
    );

    assert.equal(
        await getBalance(api, accountB),
        5000
    );

    assert.equal(countTransactions(db), 2);
});


// ========================================
// TEST 6: ATOMIC ROLLBACK
// ========================================

test("Receiver credit failure rolls back sender debit", async (t) => {

    const { api, db } = setup(t);

    const accountA = await createAccount(api);

    const accountB = await createAccount(api);

    await deposit(api, accountA, 10000);

    await deposit(
        api,
        accountB,
        Number.MAX_SAFE_INTEGER
    );

    const response = await api
        .post("/transfers")
        .send({
            fromAccountId: accountA,
            toAccountId: accountB,
            amount: 1000
        })
        .expect(409);

    assert.equal(
        response.body.error.code,
        "BALANCE_LIMIT_EXCEEDED"
    );

    assert.equal(
        await getBalance(api, accountA),
        10000
    );

    assert.equal(
        await getBalance(api, accountB),
        Number.MAX_SAFE_INTEGER
    );

    assert.equal(countTransactions(db), 2);
});


// ========================================
// TEST 7: INVALID AMOUNTS
// ========================================

test("Reject invalid deposit and transfer amounts", async (t) => {

    const { api, db } = setup(t);

    const accountA = await createAccount(api);

    const accountB = await createAccount(api);

    await deposit(api, accountA, 10000);

    const invalidAmounts = [
        0,
        -100,
        10.5,
        "1000",
        null,
        undefined,
        Number.MAX_SAFE_INTEGER + 1
    ];

    for (const amount of invalidAmounts) {

        const depositResponse = await api
            .post(`/accounts/${accountA}/deposit`)
            .send({ amount })
            .expect(400);

        assert.equal(
            depositResponse.body.error.code,
            "INVALID_AMOUNT"
        );

        const transferResponse = await api
            .post("/transfers")
            .send({
                fromAccountId: accountA,
                toAccountId: accountB,
                amount
            })
            .expect(400);

        assert.equal(
            transferResponse.body.error.code,
            "INVALID_AMOUNT"
        );
    }

    assert.equal(
        await getBalance(api, accountA),
        10000
    );

    assert.equal(
        await getBalance(api, accountB),
        0
    );

    assert.equal(countTransactions(db), 1);
});


// ========================================
// TEST 8: MISSING ACCOUNT
// ========================================

test("Reject operations on missing accounts", async (t) => {

    const { api, db } = setup(t);

    const accountA = await createAccount(api);

    await deposit(api, accountA, 10000);

    const balanceResponse = await api
        .get("/accounts/missing-account/balance")
        .expect(404);

    assert.equal(
        balanceResponse.body.error.code,
        "ACCOUNT_NOT_FOUND"
    );

    const depositResponse = await api
        .post("/accounts/missing-account/deposit")
        .send({ amount: 1000 })
        .expect(404);

    assert.equal(
        depositResponse.body.error.code,
        "ACCOUNT_NOT_FOUND"
    );

    const transferResponse = await api
        .post("/transfers")
        .send({
            fromAccountId: accountA,
            toAccountId: "missing-account",
            amount: 1000
        })
        .expect(404);

    assert.equal(
        transferResponse.body.error.code,
        "ACCOUNT_NOT_FOUND"
    );

    assert.equal(
        await getBalance(api, accountA),
        10000
    );

    assert.equal(countTransactions(db), 1);
});


// ========================================
// TEST 9: SELF TRANSFER
// ========================================

test("Reject self-transfer", async (t) => {

    const { api, db } = setup(t);

    const accountId = await createAccount(api);

    await deposit(api, accountId, 10000);

    const response = await api
        .post("/transfers")
        .send({
            fromAccountId: accountId,
            toAccountId: accountId,
            amount: 1000
        })
        .expect(400);

    assert.equal(
        response.body.error.code,
        "SELF_TRANSFER"
    );

    assert.equal(
        await getBalance(api, accountId),
        10000
    );

    assert.equal(countTransactions(db), 1);
});


// ========================================
// TEST 10: CONCURRENT TRANSFERS
// ========================================

test("Concurrent transfers cannot overspend an account", async (t) => {

    const { api, db } = setup(t);

    const accountA = await createAccount(api);

    const accountB = await createAccount(api);

    const accountC = await createAccount(api);

    await deposit(api, accountA, 10000);

    const responses = await Promise.all([

        api.post("/transfers").send({
            fromAccountId: accountA,
            toAccountId: accountB,
            amount: 7000
        }),

        api.post("/transfers").send({
            fromAccountId: accountA,
            toAccountId: accountC,
            amount: 7000
        })
    ]);

    const successful = responses.filter(
        response => response.status === 200
    );

    const refused = responses.filter(
        response => response.status === 409
    );

    assert.equal(successful.length, 1);

    assert.equal(refused.length, 1);

    assert.equal(
        refused[0].body.error.code,
        "INSUFFICIENT_FUNDS"
    );

    const balanceA = await getBalance(api, accountA);

    const balanceB = await getBalance(api, accountB);

    const balanceC = await getBalance(api, accountC);

    assert.equal(balanceA, 3000);

    assert.deepEqual(
        [balanceB, balanceC].sort((a, b) => a - b),
        [0, 7000]
    );

    assert.ok(balanceA >= 0);

    assert.ok(balanceB >= 0);

    assert.ok(balanceC >= 0);

    assert.equal(
        balanceA + balanceB + balanceC,
        10000
    );

    assert.equal(countTransactions(db), 2);
});


// ========================================
// TEST 11: MALFORMED JSON
// ========================================

test("Reject malformed JSON", async (t) => {

    const { api } = setup(t);

    const response = await api
        .post("/transfers")
        .set("Content-Type", "application/json")
        .send('{"amount":')
        .expect(400);

    assert.equal(
        response.body.error.code,
        "INVALID_JSON"
    );
});


// ========================================
// TEST 12: UNKNOWN ENDPOINT
// ========================================

test("Unknown endpoint returns 404", async (t) => {

    const { api } = setup(t);

    const response = await api
        .get("/unknown")
        .expect(404);

    assert.equal(
        response.body.error.code,
        "ROUTE_NOT_FOUND"
    );
});

test("Deposit overflow leaves balance unchanged", async (t) => {

    const { db, api } = setup(t);

    const accountA = await createAccount(api);

    const maxBalance = Number.MAX_SAFE_INTEGER;

    await deposit(api, accountA, maxBalance);

    const response = await api
        .post(`/accounts/${accountA}/deposit`)
        .send({
            amount: 1
        })
        .expect(409);

    assert.equal(
        response.body.error.code,
        "BALANCE_LIMIT_EXCEEDED"
    );

    assert.equal(
        await getBalance(api, accountA),
        maxBalance
    );

    assert.equal(
        countTransactions(db),
        1
    );
});

test("Transaction history failure rolls back transfer", async (t) => {

    const { db, api } = setup(t);

    const accountA = await createAccount(api);
    const accountB = await createAccount(api);


    await deposit(api, accountA, 10000);
    await deposit(api, accountB, 5000);

    db.exec(`
        CREATE TRIGGER fail_transaction_insert
        BEFORE INSERT ON transactions
        WHEN NEW.type = 'TRANSFER'
        BEGIN
            SELECT RAISE(
                ABORT,
                'Simulated transaction history failure'
            );
        END;
    `);

    const payload = {
        fromAccountId: accountA,
        toAccountId: accountB,
        amount: 3000
    };


    const response = await api
        .post("/transfers")
        .send(payload)
        .timeout({
            response: 3000,
            deadline: 5000
        })
        .expect(500);


    assert.equal(
        response.body.error.code,
        "INTERNAL_ERROR"
    );

    assert.equal(
        await getBalance(api, accountA),
        10000
    );

    assert.equal(
        await getBalance(api, accountB),
        5000
    );

    console.log("[8] Checking transaction count");

    assert.equal(
        countTransactions(db),
        2
    );

    db.exec(`
        DROP TRIGGER fail_transaction_insert;
    `);

    await api
        .post("/transfers")
        .send(payload)
        .timeout({
            response: 3000,
            deadline: 5000
        })
        .expect(200);

    assert.equal(
        await getBalance(api, accountA),
        7000
    );

    assert.equal(
        await getBalance(api, accountB),
        8000
    );

    assert.equal(
        countTransactions(db),
        3
    );
});

test("Reject oversized JSON request", async (t) => {

    const { db, api } = setup(t);

    const accountId = await createAccount(api);

    const response = await api
        .post(`/accounts/${accountId}/deposit`)
        .send({
            amount: 1000,
            padding: "x".repeat(20 * 1024)
        })
        .timeout({
            response: 3000,
            deadline: 5000
        })
        .expect(413);

    assert.equal(
        response.body.error.code,
        "PAYLOAD_TOO_LARGE"
    );

    assert.equal(
        await getBalance(api, accountId),
        0
    );

    assert.equal(
        countTransactions(db),
        0
    );

});