
import {
    randomUUID,
    createHash
} from "node:crypto";

import { AppError } from "../errors/app.error.js";


export class WalletService {

    // ==========================================
    // CONSTRUCTOR INJECTION
    // ==========================================

    constructor(
        repository,
        idempotencyRepository = null
    ) {

        this.repository = repository;

        this.idempotencyRepository =
            idempotencyRepository;
    }


    // ==========================================
    // 1. CREATE ACCOUNT
    // ==========================================

    createAccount() {

        const accountId = randomUUID();

        return this.repository.createAccount(
            accountId
        );
    }


    // ==========================================
    // 2. GET BALANCE
    // ==========================================

    getBalance(accountId) {

        const account =
            this.getAccountOrThrow(accountId);

        return {

            accountId: account.id,

            balance: account.balance
        };
    }


    // ==========================================
    // 3. DEPOSIT MONEY
    // ==========================================

    deposit(
        accountId,
        amount,
        idempotencyKey
    ) {

        this.validateAccountId(accountId);

        this.validateAmount(amount);


        // Generate request fingerprint

        const fingerprint =
            this.createFingerprint([

                "DEPOSIT",

                accountId,

                amount
            ]);


        // Execute deposit with idempotency protection

        return this.executeIdempotent(

            idempotencyKey,

            fingerprint,

            () => {

                // Verify account exists

                this.getAccountOrThrow(accountId);


                // Credit account

                const credited =
                    this.repository.credit(
                        accountId,
                        amount
                    );


                // Prevent balance overflow

                if (!credited) {

                    throw new AppError(

                        "Account balance limit exceeded",

                        409,

                        "BALANCE_LIMIT_EXCEEDED"
                    );
                }


                // Generate transaction ID

                const transactionId = randomUUID();


                // Record deposit transaction

                this.repository.recordTransaction({

                    id: transactionId,

                    type: "DEPOSIT",

                    toAccountId: accountId,

                    amount
                });


                // Fetch updated account

                const account =
                    this.repository.findById(
                        accountId
                    );


                // Return response

                return {

                    transactionId,

                    accountId,

                    amount,

                    balance: account.balance
                };
            }
        );
    }


    // ==========================================
    // 4. TRANSFER MONEY
    // ==========================================

    transfer(
        fromAccountId,
        toAccountId,
        amount,
        idempotencyKey
    ) {

        // Validate request

        this.validateAccountId(fromAccountId);

        this.validateAccountId(toAccountId);

        this.validateAmount(amount);


        // Prevent self-transfer

        if (fromAccountId === toAccountId) {

            throw new AppError(

                "Cannot transfer money to the same account",

                400,

                "SELF_TRANSFER"
            );
        }


        // Generate request fingerprint

        const fingerprint =
            this.createFingerprint([

                "TRANSFER",

                fromAccountId,

                toAccountId,

                amount
            ]);


        // Execute transfer with idempotency protection

        return this.executeIdempotent(

            idempotencyKey,

            fingerprint,

            () => {

                // Verify sender exists

                this.getAccountOrThrow(
                    fromAccountId
                );


                // Verify receiver exists

                this.getAccountOrThrow(
                    toAccountId
                );


                // Debit sender

                const debited =
                    this.repository.debit(
                        fromAccountId,
                        amount
                    );


                // Prevent negative balance

                if (!debited) {

                    throw new AppError(

                        "Insufficient account balance",

                        409,

                        "INSUFFICIENT_FUNDS"
                    );
                }


                // Credit receiver

                const credited =
                    this.repository.credit(
                        toAccountId,
                        amount
                    );


                // Prevent receiver balance overflow

                if (!credited) {

                    throw new AppError(

                        "Receiver balance limit exceeded",

                        409,

                        "BALANCE_LIMIT_EXCEEDED"
                    );
                }


                // Generate transaction ID

                const transactionId = randomUUID();


                // Record financial transaction

                this.repository.recordTransaction({

                    id: transactionId,

                    type: "TRANSFER",

                    fromAccountId,

                    toAccountId,

                    amount
                });


                // Fetch updated sender balance

                const sender =
                    this.repository.findById(
                        fromAccountId
                    );


                // Fetch updated receiver balance

                const receiver =
                    this.repository.findById(
                        toAccountId
                    );


                // Return transfer response

                return {

                    transactionId,

                    fromAccountId,

                    toAccountId,

                    amount,

                    fromBalance: sender.balance,

                    toBalance: receiver.balance
                };
            }
        );
    }


    // ==========================================
    // 5. IDEMPOTENCY ORCHESTRATION
    // ==========================================

    executeIdempotent(
        key,
        fingerprint,
        operation
    ) {

        // Validate optional idempotency key

        this.validateIdempotencyKey(key);


        // Start a single atomic transaction

        return this.repository.withTransaction(

            () => {

                // CASE 1:
                // No idempotency key provided

                if (key === undefined) {

                    return operation();
                }


                // Verify dependency configuration

                if (!this.idempotencyRepository) {

                    throw new Error(

                        "IdempotencyRepository is not configured"
                    );
                }


                // Search for existing key

                const existing =
                    this.idempotencyRepository
                        .findByKey(key);


                // CASE 2:
                // Idempotency key already exists

                if (existing) {

                    // Same key but different payload

                    if (
                        existing.fingerprint !==
                        fingerprint
                    ) {

                        throw new AppError(

                            "Idempotency key already used for a different request",

                            409,

                            "IDEMPOTENCY_CONFLICT"
                        );
                    }


                    // Same key and same payload
                    // Return original response

                    return existing.response;
                }


                // CASE 3:
                // New idempotency key

                const response = operation();


                // Save original response inside
                // the same database transaction

                this.idempotencyRepository.save(

                    key,

                    fingerprint,

                    response
                );


                // Return successful response
                // withTransaction handles COMMIT

                return response;
            }
        );
    }


    // ==========================================
    // 6. GENERATE REQUEST FINGERPRINT
    // ==========================================

    createFingerprint(payload) {

        return createHash("sha256")

            .update(JSON.stringify(payload))

            .digest("hex");
    }


    // ==========================================
    // 7. VALIDATE IDEMPOTENCY KEY
    // ==========================================

    validateIdempotencyKey(key) {

        // Header is optional

        if (key === undefined) {

            return;
        }


        // Allow 1 to 128 valid characters

        if (

            typeof key !== "string" ||

            !/^[A-Za-z0-9._:-]{1,128}$/.test(key)

        ) {

            throw new AppError(

                "Idempotency key must contain 1 to 128 valid characters",

                400,

                "INVALID_IDEMPOTENCY_KEY"
            );
        }
    }


    // ==========================================
    // 8. FIND ACCOUNT OR THROW ERROR
    // ==========================================

    getAccountOrThrow(accountId) {

        this.validateAccountId(accountId);

        const account =
            this.repository.findById(accountId);

        if (!account) {

            throw new AppError(

                "Account not found",

                404,

                "ACCOUNT_NOT_FOUND"
            );
        }

        return account;
    }


    // ==========================================
    // 9. VALIDATE AMOUNT
    // ==========================================

    validateAmount(amount) {

        if (

            !Number.isSafeInteger(amount) ||

            amount <= 0

        ) {

            throw new AppError(

                "Amount must be a positive integer in paise",

                400,

                "INVALID_AMOUNT"
            );
        }
    }


    // ==========================================
    // 10. VALIDATE ACCOUNT ID
    // ==========================================

    validateAccountId(accountId) {

        if (

            typeof accountId !== "string" ||

            accountId.trim().length === 0

        ) {

            throw new AppError(

                "Account ID must be a non-empty string",

                400,

                "INVALID_ACCOUNT_ID"
            );
        }
    }
}
