
import { test } from "node:test";

import assert from "node:assert/strict";

import request from "supertest";

import {
    mkdtempSync,
    rmSync
} from "node:fs";

import { tmpdir } from "node:os";

import { join } from "node:path";

import { createDatabase }
    from "../src/database/database.js";

import { createApp }
    from "../src/app.js";


// ========================================
// TEST HELPERS
// ========================================

function setup(t) {

    const db = createDatabase(":memory:");

    t.after(() => db.close());

    const api = request(createApp(db));

    return { db, api };
}


async function createAccount(api) {

    const response = await api

        .post("/accounts")

        .expect(201);

    return response.body.id;
}


async function deposit(api, accountId, amount) {

    return api

        .post(`/accounts/${accountId}/deposit`)

        .send({ amount })

        .expect(200);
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


function countKeys(db) {

    return db.prepare(`

        SELECT COUNT(*) AS count

        FROM idempotency_keys

    `).get().count;
}


// ========================================
// TEST 1: DUPLICATE DEPOSIT
// ========================================

test("Duplicate deposit executes only once", async (t) => {

    const { db, api } = setup(t);

    const account = await createAccount(api);

    const first = await api

        .post(`/accounts/${account}/deposit`)

        .set("Idempotency-Key", "deposit-001")

        .send({ amount: 10000 })

        .expect(200);


    const second = await api

        .post(`/accounts/${account}/deposit`)

        .set("Idempotency-Key", "deposit-001")

        .send({ amount: 10000 })

        .expect(200);


    assert.deepEqual(first.body, second.body);

    assert.equal(
        await getBalance(api, account),
        10000
    );

    assert.equal(countTransactions(db), 1);

    assert.equal(countKeys(db), 1);
});


// ========================================
// TEST 2: DUPLICATE TRANSFER
// ========================================

test("Duplicate transfer executes only once", async (t) => {

    const { db, api } = setup(t);

    const accountA = await createAccount(api);

    const accountB = await createAccount(api);

    await deposit(api, accountA, 10000);

    const payload = {

        fromAccountId: accountA,

        toAccountId: accountB,

        amount: 3000
    };

    const first = await api

        .post("/transfers")

        .set("Idempotency-Key", "transfer-001")

        .send(payload)

        .expect(200);


    const second = await api

        .post("/transfers")

        .set("Idempotency-Key", "transfer-001")

        .send(payload)

        .expect(200);


    assert.deepEqual(first.body, second.body);

    assert.equal(
        await getBalance(api, accountA),
        7000
    );

    assert.equal(
        await getBalance(api, accountB),
        3000
    );

    assert.equal(countTransactions(db), 2);

    assert.equal(countKeys(db), 1);
});


// ========================================
// TEST 3: DIFFERENT PAYLOAD
// ========================================

test("Same key with different amount returns conflict", async (t) => {

    const { db, api } = setup(t);

    const account = await createAccount(api);

    await api

        .post(`/accounts/${account}/deposit`)

        .set("Idempotency-Key", "deposit-001")

        .send({ amount: 10000 })

        .expect(200);


    const response = await api

        .post(`/accounts/${account}/deposit`)

        .set("Idempotency-Key", "deposit-001")

        .send({ amount: 20000 })

        .expect(409);


    assert.equal(

        response.body.error.code,

        "IDEMPOTENCY_CONFLICT"
    );

    assert.equal(
        await getBalance(api, account),
        10000
    );

    assert.equal(countTransactions(db), 1);

    assert.equal(countKeys(db), 1);
});


// ========================================
// TEST 4: DIFFERENT OPERATION
// ========================================

test("Same key cannot be reused across operations", async (t) => {

    const { db, api } = setup(t);

    // 1. Create two accounts

    const accountA = await createAccount(api);

    const accountB = await createAccount(api);


    // 2. Define idempotency key

    const key = "operation-001";


    // 3. Deposit money using the key

    await api
        .post(`/accounts/${accountA}/deposit`)
        .set("Idempotency-Key", key)
        .send({
            amount: 10000
        })
        .expect(200);


    // 4. Define transfer payload

    const payload = {

        fromAccountId: accountA,

        toAccountId: accountB,

        amount: 1000
    };


    // 5. Attempt transfer using the same key

    const response = await api
        .post("/transfers")
        .set("Idempotency-Key", key)
        .send(payload)
        .expect(409);


    // 6. Verify idempotency conflict

    assert.equal(

        response.body.error.code,

        "IDEMPOTENCY_CONFLICT"
    );


    // 7. Verify balances remain unchanged

    assert.equal(

        await getBalance(api, accountA),

        10000
    );

    assert.equal(

        await getBalance(api, accountB),

        0
    );


    // 8. Verify transaction count

    assert.equal(

        countTransactions(db),

        1
    );


    // 9. Verify idempotency record count

    assert.equal(

        countKeys(db),

        1
    );
});


// ========================================
// TEST 5: CONCURRENT DUPLICATE REQUESTS
// ========================================

test("Concurrent duplicate transfers execute once", async (t) => {

    const { db, api } = setup(t);

    const accountA = await createAccount(api);

    const accountB = await createAccount(api);

    await deposit(api, accountA, 10000);

    const payload = {

        fromAccountId: accountA,

        toAccountId: accountB,

        amount: 7000
    };

    const responses = await Promise.all(

        Array.from({ length: 5 }, () =>

            api

                .post("/transfers")

                .set(
                    "Idempotency-Key",
                    "concurrent-001"
                )

                .send(payload)

                .expect(200)
        )
    );

    for (const response of responses) {

        assert.deepEqual(

            response.body,

            responses[0].body
        );
    }

    const balanceA =
        await getBalance(api, accountA);

    const balanceB =
        await getBalance(api, accountB);

    assert.equal(balanceA, 3000);

    assert.equal(balanceB, 7000);

    assert.equal(balanceA + balanceB, 10000);

    assert.equal(countTransactions(db), 2);

    assert.equal(countKeys(db), 1);
});


// ========================================
// TEST 6: FAILED OPERATION AND RETRY
// ========================================

test("Failed transfer does not consume idempotency key", async (t) => {

    const { db, api } = setup(t);

    const accountA = await createAccount(api);

    const accountB = await createAccount(api);

    const payload = {

        fromAccountId: accountA,

        toAccountId: accountB,

        amount: 5000
    };

    const failed = await api

        .post("/transfers")

        .set("Idempotency-Key", "retry-001")

        .send(payload)

        .expect(409);

    assert.equal(

        failed.body.error.code,

        "INSUFFICIENT_FUNDS"
    );

    assert.equal(countKeys(db), 0);

    assert.equal(countTransactions(db), 0);


    // Add funds and retry the same operation

    await deposit(api, accountA, 10000);

    await api

        .post("/transfers")

        .set("Idempotency-Key", "retry-001")

        .send(payload)

        .expect(200);


    assert.equal(
        await getBalance(api, accountA),
        5000
    );

    assert.equal(
        await getBalance(api, accountB),
        5000
    );

    assert.equal(countKeys(db), 1);

    assert.equal(countTransactions(db), 2);
});


// ========================================
// TEST 7: BACKWARD COMPATIBILITY
// ========================================

test("Requests without keys execute independently", async (t) => {

    const { db, api } = setup(t);

    const account = await createAccount(api);

    await deposit(api, account, 1000);

    await deposit(api, account, 1000);

    assert.equal(
        await getBalance(api, account),
        2000
    );

    assert.equal(countTransactions(db), 2);

    assert.equal(countKeys(db), 0);
});


// ========================================
// TEST 8: INVALID KEY
// ========================================

test("Reject invalid idempotency keys", async (t) => {

    const { db, api } = setup(t);

    const account = await createAccount(api);

    const invalidKeys = [

        "",

        "invalid key",

        "a".repeat(129),

        "invalid/key"
    ];

    for (const key of invalidKeys) {

        const response = await api

            .post(`/accounts/${account}/deposit`)

            .set("Idempotency-Key", key)

            .send({ amount: 1000 })

            .expect(400);

        assert.equal(

            response.body.error.code,

            "INVALID_IDEMPOTENCY_KEY"
        );
    }

    assert.equal(
        await getBalance(api, account),
        0
    );

    assert.equal(countTransactions(db), 0);

    assert.equal(countKeys(db), 0);
});


// ========================================
// TEST 9: RESTART PERSISTENCE
// ========================================

test("Idempotency survives database restart", async (t) => {

    const directory = mkdtempSync(

        join(tmpdir(), "wallet-idempotency-")
    );

    const databasePath = join(

        directory,

        "wallet.db"
    );

    let db = null;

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

    db = createDatabase(databasePath);

    const api1 = request(createApp(db));

    const account = await createAccount(api1);

    const first = await api1

        .post(`/accounts/${account}/deposit`)

        .set("Idempotency-Key", "restart-001")

        .send({ amount: 10000 })

        .expect(200);


    // Close original connection

    db.close();

    db = null;


    // Reopen same database file

    db = createDatabase(databasePath);

    const api2 = request(createApp(db));

    const second = await api2

        .post(`/accounts/${account}/deposit`)

        .set("Idempotency-Key", "restart-001")

        .send({ amount: 10000 })

        .expect(200);


    assert.deepEqual(first.body, second.body);

    assert.equal(
        await getBalance(api2, account),
        10000
    );

    assert.equal(countTransactions(db), 1);

    assert.equal(countKeys(db), 1);
});


// ========================================
// TEST 10: ATOMIC IDEMPOTENCY ROLLBACK
// ========================================

test("Idempotency insert failure rolls back transfer", async (t) => {

    const { db, api } = setup(t);

    console.log("[1] Database initialized");

    const accountA = await createAccount(api);
    const accountB = await createAccount(api);

    await deposit(api, accountA, 10000);

    console.log("[2] Accounts created and funded");

    db.exec(`
        CREATE TRIGGER fail_idempotency_insert
        BEFORE INSERT ON idempotency_keys
        BEGIN
            SELECT RAISE(
                ABORT,
                'Simulated idempotency insert failure'
            );
        END;
    `);

    console.log("[3] Failure trigger created");

    const payload = {
        fromAccountId: accountA,
        toAccountId: accountB,
        amount: 3000
    };

    console.log("[4] Sending failing transfer");

    const response = await api
        .post("/transfers")
        .set("Idempotency-Key", "rollback-001")
        .send(payload)
        .timeout({
            response: 3000,
            deadline: 5000
        })
        .expect(500);

    console.log("[5] HTTP 500 received");

    assert.equal(
        response.body.error.code,
        "INTERNAL_ERROR"
    );

    assert.equal(
        await getBalance(api, accountA),
        10000
    );

    console.log("[6] Sender rollback verified");

    assert.equal(
        await getBalance(api, accountB),
        0
    );

    console.log("[7] Receiver rollback verified");

    assert.equal(countTransactions(db), 1);
    assert.equal(countKeys(db), 0);

    console.log("[8] Database records verified");

    db.exec(`
        DROP TRIGGER fail_idempotency_insert;
    `);

    console.log("[9] Failure trigger removed");

    await api
        .post("/transfers")
        .set("Idempotency-Key", "rollback-001")
        .send(payload)
        .timeout({
            response: 3000,
            deadline: 5000
        })
        .expect(200);

    console.log("[10] Retry successful");

    assert.equal(
        await getBalance(api, accountA),
        7000
    );

    assert.equal(
        await getBalance(api, accountB),
        3000
    );

    assert.equal(countTransactions(db), 2);
    assert.equal(countKeys(db), 1);

    console.log("[11] All assertions passed");
});