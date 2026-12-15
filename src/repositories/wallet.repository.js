
export class WalletRepository {

    constructor(db) {

        this.db = db;

        this.statements = {

            createAccount: db.prepare(`
                INSERT INTO accounts (id)
                VALUES (?)
            `),

            findById: db.prepare(`
                SELECT id, balance, created_at
                FROM accounts
                WHERE id = ?
            `),

            credit: db.prepare(`
                UPDATE accounts
                SET balance = balance + ?
                WHERE id = ?
                  AND balance <= 9007199254740991 - ?
            `),

            debit: db.prepare(`
                UPDATE accounts
                SET balance = balance - ?
                WHERE id = ?
                  AND balance >= ?
            `),

            recordTransaction: db.prepare(`
                INSERT INTO transactions (
                    id,
                    type,
                    from_account_id,
                    to_account_id,
                    amount
                )
                VALUES (?, ?, ?, ?, ?)
            `)
        };
    }

    createAccount(id) {

        this.statements.createAccount.run(id);

        return this.findById(id);
    }

    findById(id) {

        return this.statements.findById.get(id);
    }

    credit(accountId, amount) {

        this.validateAmount(amount);

        const result = this.statements.credit.run(
            amount,
            accountId,
            amount
        );

        return result.changes === 1;
    }

    debit(accountId, amount) {

        this.validateAmount(amount);

        const result = this.statements.debit.run(
            amount,
            accountId,
            amount
        );

        return result.changes === 1;
    }

    recordTransaction(transaction) {

        const {
            id,
            type,
            fromAccountId = null,
            toAccountId,
            amount
        } = transaction;

        this.validateAmount(amount);

        this.statements.recordTransaction.run(
            id,
            type,
            fromAccountId,
            toAccountId,
            amount
        );

        return transaction;
    }

    validateAmount(amount) {

        if (!Number.isSafeInteger(amount) || amount <= 0) {

            throw new RangeError(
                "Amount must be a positive safe integer"
            );
        }
    }

    withTransaction(callback) {

        this.db.exec("BEGIN IMMEDIATE");
    
        try {
    
            const result = callback();
    
            if (
                result &&
                typeof result.then === "function"
            ) {
                throw new TypeError(
                    "Transaction callback must be synchronous"
                );
            }
    
            this.db.exec("COMMIT");
    
            return result;
    
        } catch (error) {
    
            try {
    
                this.db.exec("ROLLBACK");
    
            } catch (rollbackError) {
    
                throw new AggregateError(
                    [error, rollbackError],
                    "Transaction and rollback failed"
                );
            }
    
            throw error;
        }
    }
}


